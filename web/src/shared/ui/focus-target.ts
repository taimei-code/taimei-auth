import { Component } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";

const focusTargetRef = (id: string) => Html.ref(id, "h1");

export const asFocusTarget = <M>(builder: Html.H<M>["h1"] | Html.H<M>["h2"], id: string) =>
  builder.id(id).attr("tabindex", "-1").ref(focusTargetRef(id));

export const focusTarget = (id: string) =>
  HtmlCommand.focus(focusTargetRef(id), () => Component.noop);

export const openerRef = (name: string) => Html.ref(name, "button");

export const focusOpener = (name: string) =>
  HtmlCommand.focus(openerRef(name), () => Component.noop);
