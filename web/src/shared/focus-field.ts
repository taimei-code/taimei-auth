import { Component } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";

export const fieldRef = (id: string) => Html.ref(id, "input");

export const focusField = (id: string) => HtmlCommand.focus(fieldRef(id), () => Component.noop);
