export interface Authenticated {
  ownerId: string;
  csrfToken: string;
}

export interface NewSession extends Authenticated {
  sessionToken: string;
}
