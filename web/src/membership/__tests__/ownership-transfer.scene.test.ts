import { describe, test } from "bun:test";
import { Effect } from "effect";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { PageOperations } from "../../account/page-operations";
import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import {
  askedToClose,
  keptWhileClosing,
  settledClosed,
} from "../../shared/__tests__/settled-dialog";
import { recordingSpaHttpClient } from "../../shared/__tests__/replying-spa-http-client";
import {
  LoadCandidates,
  OwnershipTransferMessage,
  OwnershipTransferNoDeps,
  TransferOwnership,
} from "../ownership-transfer";
import {
  CLOSE_TRANSFER,
  TRANSFER_DIALOG,
  openTransferHost,
  TRANSFER_PROPS,
} from "./ownership-transfer-play";
import {
  membersOnWire,
  OPEN_TRANSFER,
  TRANSFER,
} from "../../shared/__tests__/ownership-transfer-screen";

const DIALOG_KEY = "ownership-transfer";

const FIRST = { userId: "user-1", label: "メイト 1" };
const SECOND = { userId: "user-2", label: "メイト 2" };

const transferScene = Effect.map(HtmlScene.make(OwnershipTransferNoDeps, TRANSFER_PROPS), (s) =>
  s.shared(PageOperations, { isCompanyChanging: false, isPageOperating: false }),
);

type TransferScene = Effect.Success<typeof transferScene>;

const scene = (body: (s: TransferScene) => void) => runScoped(Effect.map(transferScene, body));

const listing = (s: TransferScene, candidates: ReadonlyArray<typeof FIRST>) =>
  s
    .click(OPEN_TRANSFER)
    .resolve(LoadCandidates, OwnershipTransferMessage.SucceededLoadCandidates({ candidates }));

const rowOf = ({ label }: typeof FIRST) => Locator.text(`${label}委譲`);

const transferTo = (candidate: typeof FIRST) => Locator.inside(rowOf(candidate), TRANSFER);

const spinnerOf = (candidate: typeof FIRST) =>
  Locator.inside(rowOf(candidate), Locator.className("animate-spin"));

describe("オーナーの委譲の dialog", () => {
  test("題名と、事業所の名前を入れた説明を出し、自分を除いたメンバーを並べる", async () => {
    const { layer } = recordingSpaHttpClient(() => membersOnWire(["user-1", "メイト 1"]));
    await runOnTestHost(
      Effect.gen(function* () {
        const { play } = yield* openTransferHost(layer);
        yield* play.click(OPEN_TRANSFER);
        yield* play.expect(TRANSFER_DIALOG).toExist();
        yield* play
          .expect(
            Locator.text(
              "「事業所A」のオーナーを別のメンバーに委譲します。あなたは管理者になります。",
            ),
          )
          .toExist();
        yield* play.expect(Locator.text("メイト 1")).toExist();
        yield* play.expect(Locator.text("自分")).toBeAbsent();
      }),
    );
  });

  test("候補を読んでいる間は読み込み中を、候補が居なければ招待を促す文言を出す", async () => {
    await scene((s) => {
      s.click(OPEN_TRANSFER)
        .keepPending(LoadCandidates)
        .expect(Locator.text("読み込み中…"))
        .toExist();
      s.resolve(
        LoadCandidates,
        OwnershipTransferMessage.SucceededLoadCandidates({ candidates: [] }),
      );
      s.expect(
        Locator.text("委譲できるメンバーがいません。先にメンバーを招待してください。"),
      ).toExist();
    });
  });

  test("候補を読めないと、dialog の中に取得の失敗の文言を出す", async () => {
    await scene((s) => {
      s.click(OPEN_TRANSFER).resolve(
        LoadCandidates,
        OwnershipTransferMessage.FailedLoadCandidates({ failure: "Unexpected" }),
      );
      s.expect(Locator.text("メンバーの取得に失敗しました。")).toExist();
    });
  });

  test("送信中は、押した相手の行だけを処理中にし、どの行の委譲も閉じるも押せない", async () => {
    await scene((s) => {
      listing(s, [FIRST, SECOND]).click(transferTo(FIRST)).keepPending(TransferOwnership);
      s.expect(spinnerOf(FIRST)).toExist();
      s.expect(spinnerOf(SECOND)).toBeAbsent();
      s.expect(transferTo(FIRST)).toHaveAttribute("aria-disabled", "true");
      s.expect(transferTo(SECOND)).toHaveAttribute("aria-disabled", "true");
      s.expect(CLOSE_TRANSFER).toBeDisabled();
      s.resolve(
        TransferOwnership,
        OwnershipTransferMessage.FailedTransferOwnership({ failure: "Unexpected" }),
      );
      s.expect(CLOSE_TRANSFER).toHaveAttributes(ENABLED);
    });
  });

  test("閉じる animation の間は候補を描いたまま操作できず、終わると消す", async () => {
    await scene((s) => {
      listing(s, [FIRST]);
      askedToClose(s, DIALOG_KEY);
      keptWhileClosing(s, DIALOG_KEY).expect(Locator.text(FIRST.label)).toExist();
      s.expect(TRANSFER).toBeAbsent();
      settledClosed(s, DIALOG_KEY).expect(Locator.text(FIRST.label)).toBeAbsent();
    });
  });
});
