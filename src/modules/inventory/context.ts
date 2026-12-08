import { ValidationError } from "@/server/errors";
import type { AuthContext } from "@/server/authz/guard";
import { zodToFieldErrors } from "@/modules/products/schema";

export type InventoryContext = Pick<AuthContext, "userId" | "userName" | "organizationId" | "permissions">;
export type Clock = { now?: Date };

export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export function parse<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: import("zod").ZodError } }, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw new ValidationError("Bitte prüfen Sie die markierten Felder.", zodToFieldErrors(r.error));
  return r.data;
}

export const actorOf = (ctx: InventoryContext) => ({ userId: ctx.userId, userName: ctx.userName });
