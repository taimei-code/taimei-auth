import { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { cardClassNames } from "../shared/ui/class-names";

type AuthPageCardWidth = "sm" | "md";

const CARD_WIDTH_CLASS: Record<AuthPageCardWidth, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
};

type AuthPageCardContent<M> = Readonly<{
  title: string;
  description: string;
  width: AuthPageCardWidth;
  content: View.Children<M, never>;
  hidden?: View.Children<M, never>;
  outside?: View.Children<M, never>;
}>;

export const authPageCardView = <M>(h: Html.H<M>, card: AuthPageCardContent<M>): View.Element<M> =>
  View.build(
    h.main.class(
      "relative flex min-h-svh flex-col items-center justify-center gap-6 bg-background p-6 md:p-10",
    ),
    [
      card.hidden,
      h.div
        .class(`${cardClassNames.root} w-full ${CARD_WIDTH_CLASS[card.width]}`)
        .children(
          h.div
            .class(cardClassNames.header)
            .children(
              h.h1.class(cardClassNames.title).children(card.title),
              h.div.class(cardClassNames.description).children(card.description),
            ),
          h.div.class(`${cardClassNames.content} space-y-4`).children(card.content),
          h.div
            .class(`${cardClassNames.footer} text-xs text-muted-foreground`)
            .children("URL が auth.taimei-code.com であることを確認してください"),
        ),
      card.outside,
    ],
  );
