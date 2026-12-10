export interface Grant {
  id: string;
  ownerId: string;
  notebookIds: string[];
  scopes: string[];
}
