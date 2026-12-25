export { generateCompanyId } from "@/db/repositories/company";
export { generateInvitationId, generateInvitationToken } from "@/db/repositories/invitation";
export { generateMembershipId } from "@/db/repositories/membership";
export { generateEnrollmentId, generateRecoveryCodeId } from "@/db/repositories/mfa-totp";
export { generatePasskeyId } from "@/db/repositories/passkey";

export const generateLoginChallengeId = () => `mfa-lc-${crypto.randomUUID()}`;
