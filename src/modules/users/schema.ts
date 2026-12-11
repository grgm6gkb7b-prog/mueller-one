import { z } from "zod";

/**
 * Validierung der Benutzerverwaltung (Oberfläche und REST-API).
 * Passwortregel: 12–128 Zeichen (wie Better Auth konfiguriert), nicht gleich der E-Mail-Adresse.
 */

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

const name = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() : v),
  z.string({ error: "Bitte einen Namen angeben." }).min(2, "Bitte einen Namen angeben (mindestens 2 Zeichen).").max(100, "Maximal 100 Zeichen erlaubt."),
);
const email = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
  z.email({ error: "Bitte eine gültige E-Mail-Adresse angeben." }).max(254, "Maximal 254 Zeichen erlaubt."),
);
export const password = z
  .string({ error: "Bitte ein Passwort angeben." })
  .min(PASSWORD_MIN, `Das Passwort muss mindestens ${PASSWORD_MIN} Zeichen lang sein.`)
  .max(PASSWORD_MAX, `Das Passwort darf höchstens ${PASSWORD_MAX} Zeichen lang sein.`);
const roleIds = z.array(z.uuid({ error: "Unbekannte Rolle." }), { error: "Bitte Rollen auswählen." }).max(20);

export const userCreateSchema = z
  .object({ name, email, password, roleIds: roleIds.min(1, "Bitte mindestens eine Rolle zuweisen.") })
  .refine((v) => v.password.toLowerCase() !== v.email, { path: ["password"], message: "Das Passwort darf nicht der E-Mail-Adresse entsprechen." });

export const userUpdateSchema = z.object({
  name: name.optional(),
  roleIds: roleIds.optional(),
  isActive: z.boolean().optional(),
});

export const passwordResetSchema = z.object({ password });

export const ownPasswordSchema = z
  .object({ currentPassword: z.string({ error: "Bitte das bisherige Passwort angeben." }).min(1, "Bitte das bisherige Passwort angeben."), newPassword: password })
  .refine((v) => v.currentPassword !== v.newPassword, { path: ["newPassword"], message: "Das neue Passwort muss sich vom bisherigen unterscheiden." });

export const roleMfaSchema = z.object({ requiresMfa: z.boolean({ error: "Bitte Ja oder Nein angeben." }) });

export type UserCreateInput = z.input<typeof userCreateSchema>;
export type UserUpdateInput = z.input<typeof userUpdateSchema>;
