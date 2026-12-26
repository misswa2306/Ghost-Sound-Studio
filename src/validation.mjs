import { z } from 'zod';

export const emailSchema = z.string().trim().email().max(254).transform((email) => email.toLowerCase());
const passwordSchema = z.string().min(6, 'Le mot de passe doit contenir au moins 6 caractères.').max(128);

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  confirmPassword: z.string().min(1, 'Confirme ton mot de passe.').max(128)
}).strict().refine(
  ({ password, confirmPassword }) => password === confirmPassword,
  {
    path: ['confirmPassword'],
    message: 'Les mots de passe ne correspondent pas.'
  }
);

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128)
}).strict();

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
  confirmNewPassword: z.string().min(1).max(128)
}).strict().refine(
  ({ newPassword, confirmNewPassword }) => newPassword === confirmNewPassword,
  {
    path: ['confirmNewPassword'],
    message: 'Les nouveaux mots de passe ne correspondent pas.'
  }
);

export const forgotPasswordSchema = z.object({ email: emailSchema }).strict();

export const resetPasswordSchema = z.object({
  token: z.string().min(1).max(500),
  password: passwordSchema,
  confirmPassword: z.string().min(1).max(128)
}).strict().refine(
  ({ password, confirmPassword }) => password === confirmPassword,
  { path: ['confirmPassword'], message: 'Les mots de passe ne correspondent pas.' }
);

const preferenceSchema = z.preprocess((value) => {
  if (typeof value !== 'string') return value ?? [];
  try {
    return JSON.parse(value);
  } catch {
    return [value];
  }
}, z.array(z.enum(['rec_mix_master', 'remote_mix'])).max(2));

export const avatarChoiceSchema = z.object({
  avatarChoice: z.enum(['orbit', 'wave', 'star', 'mic', 'spark'])
}).strict();

export const profileSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
  artistName: z.string().trim().min(1).max(80),
  phone: z.union([z.string().trim().max(40), z.literal('')]).optional().default(''),
  preferences: preferenceSchema.optional().default([]),
  avatarChoice: avatarChoiceSchema.shape.avatarChoice.optional()
});
