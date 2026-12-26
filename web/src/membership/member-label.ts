import type { Member } from "@core/membership/membership-contract";

export const memberLabel = (member: Pick<Member, "userName" | "userEmail">): string =>
  member.userName || member.userEmail;

export const distinctMemberLabel = ({
  label,
  email,
}: Readonly<{ label: string; email: string }>) => (label === email ? email : `${label} (${email})`);
