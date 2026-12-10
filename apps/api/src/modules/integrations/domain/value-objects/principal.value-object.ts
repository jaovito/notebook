export interface Principal {
  issuer: string;
  clientId: string;
  subject: string;
  authenticatedAt: number;
  scopes: string[];
}
