UPDATE users SET email_verified = 1 WHERE email_verified <> 1;
DROP TABLE IF EXISTS email_otps;
