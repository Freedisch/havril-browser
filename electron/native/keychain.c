// Reads one generic password from the macOS keychain, for Havril's main process.
//
// Havril reads other browsers' keys ("Arc Safe Storage", "Chrome Safe Storage", ...) through this module instead of
// Apple's `security` tool. macOS then names Havril in its prompt, and "Always Allow" trusts Havril alone. Granting it to
// `security` would let any program on the Mac read the key through that tool without asking.
//
// The lookup runs on a worker thread, because it waits while macOS shows its prompt.
// Built by scripts/build-native.mjs as a Node-API module, so the same file loads in Node and in Electron.

#include <node_api.h>
#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
  napi_async_work work;
  napi_deferred deferred;
  char *service;
  char *account;  // NULL matches any account.
  OSStatus status;
  char *secret;
  size_t length;
} Lookup;

static char *copy_string_argument(napi_env env, napi_value value) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, NULL, 0, &length) != napi_ok || length == 0 || length > 1024) return NULL;
  char *text = malloc(length + 1);
  if (!text) return NULL;
  napi_get_value_string_utf8(env, value, text, length + 1, &length);
  return text;
}

static void wipe(char *text, size_t length) {
  if (!text) return;
  volatile char *bytes = text;
  while (length--) *bytes++ = 0;
}

static void execute(napi_env env, void *data) {
  (void)env;
  Lookup *lookup = data;
  CFStringRef service = CFStringCreateWithCString(NULL, lookup->service, kCFStringEncodingUTF8);
  CFStringRef account = lookup->account ? CFStringCreateWithCString(NULL, lookup->account, kCFStringEncodingUTF8) : NULL;
  CFMutableDictionaryRef query = CFDictionaryCreateMutable(NULL, 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  CFDictionarySetValue(query, kSecClass, kSecClassGenericPassword);
  CFDictionarySetValue(query, kSecAttrService, service);
  if (account) CFDictionarySetValue(query, kSecAttrAccount, account);
  CFDictionarySetValue(query, kSecMatchLimit, kSecMatchLimitOne);
  CFDictionarySetValue(query, kSecReturnData, kCFBooleanTrue);

  CFTypeRef result = NULL;
  lookup->status = SecItemCopyMatching(query, &result);
  if (lookup->status == errSecSuccess && result && CFGetTypeID(result) == CFDataGetTypeID()) {
    CFDataRef secret = result;
    lookup->length = (size_t)CFDataGetLength(secret);
    lookup->secret = malloc(lookup->length + 1);
    if (lookup->secret) {
      memcpy(lookup->secret, CFDataGetBytePtr(secret), lookup->length);
      lookup->secret[lookup->length] = 0;
    } else {
      lookup->status = errSecAllocate;
    }
  } else if (lookup->status == errSecSuccess) {
    lookup->status = errSecDecode;
  }
  if (result) CFRelease(result);
  CFRelease(query);
  if (account) CFRelease(account);
  CFRelease(service);
}

static const char *error_code(OSStatus status) {
  switch (status) {
    case errSecUserCanceled: return "canceled";
    case errSecAuthFailed: return "denied";
    case errSecInteractionNotAllowed: return "locked";
    default: return "failed";
  }
}

static void complete(napi_env env, napi_status status, void *data) {
  Lookup *lookup = data;
  napi_value value;
  if (status == napi_ok && lookup->status == errSecSuccess) {
    napi_create_string_utf8(env, lookup->secret, lookup->length, &value);
    napi_resolve_deferred(env, lookup->deferred, value);
  } else if (status == napi_ok && lookup->status == errSecItemNotFound) {
    napi_get_null(env, &value);
    napi_resolve_deferred(env, lookup->deferred, value);
  } else {
    char message[160];
    snprintf(message, sizeof message, "The keychain lookup failed (%d)", (int)lookup->status);
    napi_value code, text, error, number;
    napi_create_string_utf8(env, error_code(lookup->status), NAPI_AUTO_LENGTH, &code);
    napi_create_string_utf8(env, message, NAPI_AUTO_LENGTH, &text);
    napi_create_error(env, code, text, &error);
    napi_create_int32(env, (int32_t)lookup->status, &number);
    napi_set_named_property(env, error, "status", number);
    napi_reject_deferred(env, lookup->deferred, error);
  }
  napi_delete_async_work(env, lookup->work);
  wipe(lookup->secret, lookup->length);
  free(lookup->secret);
  free(lookup->service);
  free(lookup->account);
  free(lookup);
}

// readPassword(service: string, account: string | null): Promise<string | null>. Null when there is no such item.
static napi_value read_password(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  napi_valuetype account_type = napi_undefined;
  if (argc >= 2) napi_typeof(env, argv[1], &account_type);

  Lookup *lookup = calloc(1, sizeof *lookup);
  if (!lookup) { napi_throw_error(env, NULL, "Out of memory"); return NULL; }
  lookup->service = argc >= 1 ? copy_string_argument(env, argv[0]) : NULL;
  if (account_type == napi_string) lookup->account = copy_string_argument(env, argv[1]);
  if (!lookup->service || (account_type == napi_string && !lookup->account) || (account_type != napi_string && account_type != napi_null && account_type != napi_undefined)) {
    free(lookup->service);
    free(lookup->account);
    free(lookup);
    napi_throw_type_error(env, NULL, "readPassword(service, account) takes a service name and an account name or null");
    return NULL;
  }

  napi_value promise, name;
  napi_create_promise(env, &lookup->deferred, &promise);
  napi_create_string_utf8(env, "havril:keychain", NAPI_AUTO_LENGTH, &name);
  napi_create_async_work(env, NULL, name, execute, complete, lookup, &lookup->work);
  napi_queue_async_work(env, lookup->work);
  return promise;
}

NAPI_MODULE_INIT() {
  napi_value function;
  napi_create_function(env, "readPassword", NAPI_AUTO_LENGTH, read_password, NULL, &function);
  napi_set_named_property(env, exports, "readPassword", function);
  return exports;
}
