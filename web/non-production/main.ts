import { Effect, Layer, Schema } from "effect";
import { BrowserHost } from "effect/ui/html";

import { crashView } from "../src/shared/crash-view";
import { DevHome } from "./DevHome";
import { PAGE_PROPS_ELEMENT_ID, PagePropsFromJson } from "./page-props";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("root element #root not found");
}

const props = Schema.decodeUnknownOption(PagePropsFromJson)(
  document.getElementById(PAGE_PROPS_ELEMENT_ID)?.textContent,
);

Layer.launch(BrowserHost.mount(DevHome, props, root, { fallback: crashView })).pipe(Effect.runFork);
