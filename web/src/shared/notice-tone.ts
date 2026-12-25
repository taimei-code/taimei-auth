import { Schema } from "effect";

export const NoticeTone = Schema.Literals(["Success", "Error"]);
export type NoticeTone = typeof NoticeTone.Type;
