// The build generates this module from web/variants.json with Ajv's
// standalone code (build.mjs); it validates the T8 to T10 import variants.
declare module "bonfire:validators" {
  type Validator = ((data: unknown) => boolean) & { errors?: unknown[] | null };
  export const t8: Validator;
  export const t9: Validator;
  export const t10: Validator;
}
