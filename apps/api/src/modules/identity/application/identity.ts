export interface Authenticated {
  ownerId: string;
  csrfToken: string;
}

interface NewSession extends Authenticated {
  sessionToken: string;
}

interface ResetEnrollment {
  challenge: string;
  totpUri: string;
  recoveryCodes: string[];
}

export interface IdentityService {
  login(
    login: string,
    password: string,
    address: string,
    context: string,
  ): Promise<string | undefined>;
  verify(
    token: string,
    code: string,
    address: string,
    context: string,
    oldSession?: string,
    requireSession?: boolean,
  ): Promise<NewSession | undefined>;
  session(token: string): Promise<Authenticated | undefined>;
  reauthenticate(
    token: string,
    password: string,
    code: string,
    address: string,
  ): Promise<NewSession | undefined>;
  logout(token: string): Promise<void>;
  recover(
    login: string,
    code: string,
    address: string,
    context: string,
  ): Promise<string | undefined>;
  reset(
    token: string,
    password: string,
    address: string,
    context: string,
  ): Promise<ResetEnrollment | undefined>;
}
