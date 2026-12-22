import type { HtmlScene } from "effect/ui/html/testing";
import { Dialog } from "effect/ui/kit";

const STILL_MOUNTED = {
  mounted: true,
  started: true,
  nestedOpen: 0,
  trigger: null,
  reason: null,
  openMethod: null,
  closeMethod: null,
};

export const keptWhileClosing = <S extends HtmlScene.Steps.Any>(scene: S, key: string) =>
  scene.givenChild(Dialog, key, STILL_MOUNTED);

export const settledClosed = <S extends HtmlScene.Steps.Any>(scene: S, key: string) =>
  scene.childEmit(Dialog, key, { _tag: "Settled", open: false });

export const askedToClose = <S extends HtmlScene.Steps.Any>(scene: S, key: string) =>
  scene.childEmit(Dialog, key, { _tag: "RequestedClose", reason: "close-press" });
