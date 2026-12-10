export interface ResetEnrollment {
  challenge: string;
  totpUri: string;
  recoveryCodes: string[];
}
