// What the Arc importer produces and the database stores. The database owns this shape, so it does not depend on the importer.
export interface ImportedArcFolder {
  sourceId: string;
  name: string;
  parentSourceId?: string;
  pinned: boolean;
  position: number;
}

export interface ImportedArcTab {
  title: string;
  url: string;
  pinned: boolean;
  favorite: boolean;
  folderSourceId?: string;
  position: number;
  lastActiveAt: number;
}

export interface ImportedArcSpace {
  name: string;
  color?: string;
  folders: ImportedArcFolder[];
  tabs: ImportedArcTab[];
}
