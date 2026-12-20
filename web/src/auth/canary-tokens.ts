import { Option } from "effect";
import type { View } from "effect/ui";
import { type Html, HtmlHead } from "effect/ui/html";

import { hiddenTrapLinkView } from "../shared/ui/hidden-trap-link-view";
import { hiddenInputView } from "../shared/ui/input-view";

export const maybeCanaryTokenIdOf = (configured: string | undefined): Option.Option<string> =>
  Option.fromNullishOr(configured).pipe(Option.filter((tokenId) => tokenId !== ""));

export const canaryIconId = "canary-token-icon";

const canaryLinkHref = (tokenId: string): string => `/auth/canary-token/${tokenId}`;

const canaryIconHref = (tokenId: string): string => `${canaryLinkHref(tokenId)}.ico`;

export const canaryHeadOf = (maybeTokenId: Option.Option<string>): ReadonlyArray<HtmlHead.Link> =>
  Option.match(maybeTokenId, {
    onNone: () => [],
    onSome: (tokenId) => [
      HtmlHead.link({
        rel: "icon",
        href: canaryIconHref(tokenId),
        type: "image/x-icon",
        key: canaryIconId,
      }),
    ],
  });

export const canaryTokensView = <M>(
  h: Html.H<M>,
  maybeTokenId: Option.Option<string>,
): ReadonlyArray<View.Element<M>> =>
  Option.match(maybeTokenId, {
    onNone: () => [],
    onSome: (tokenId) => [
      hiddenTrapLinkView(h, { href: canaryLinkHref(tokenId) }),
      hiddenInputView(h, { name: "canary_token", value: tokenId }),
    ],
  });
