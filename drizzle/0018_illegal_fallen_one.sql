ALTER TABLE "mfa_recovery_code" DROP CONSTRAINT "mfa_recovery_code_user_id_user_id_fk";
--> statement-breakpoint
ALTER TABLE "mfa_recovery_code" ADD CONSTRAINT "mfa_recovery_code_user_id_mfa_totp_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."mfa_totp"("user_id") ON DELETE cascade ON UPDATE no action NOT VALID;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "mfa_recovery_code" AS code
    WHERE NOT EXISTS (SELECT 1 FROM "mfa_totp" AS registration WHERE registration."user_id" = code."user_id")
  ) THEN
    ALTER TABLE "mfa_recovery_code" VALIDATE CONSTRAINT "mfa_recovery_code_user_id_mfa_totp_user_id_fk";
  END IF;
END
$$;
