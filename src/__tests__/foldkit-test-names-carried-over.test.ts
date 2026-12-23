import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CallExpression, Node } from "typescript/unstable/ast";
import {
  isCallExpression,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isPropertyAccessExpression,
  isStringLiteral,
  isTemplateExpression,
} from "typescript/unstable/ast/is";

import { REPO_ROOT } from "./config-invariant-helpers";
import { repoFiles } from "./source-scan";
import { withFixtureProject } from "./web-domain-structure-helpers";

const FOLDKIT_TESTS_GLOB = ":(glob)web/**/__tests__/foldkit/*.test.ts";

const FOLDKIT_TESTS_DIRECTORY = "/__tests__/foldkit/";

const PAIRS_BEING_FILLED_BY_PAGE_TASKS = [
  "account-application.story.test.ts",
  "account-company-exclusion.story.test.ts",
  "account-screen.story.test.ts",
];

const DESCRIBES_CARRIED_BY_PAGE_TASKS = [
  { file: "account-application.story.test.ts", describeTitle: "アカウント管理画面の入口の確認" },
  { file: "account-application.story.test.ts", describeTitle: "枠の遷移とログアウト" },
  { file: "account-application.story.test.ts", describeTitle: "アカウント管理画面の知らない path" },
  {
    file: "account-application.story.test.ts",
    describeTitle: "現在の事業所の session の切れた操作",
  },
  { file: "account-application.story.test.ts", describeTitle: "サイドバーの nav" },
  { file: "account-application.story.test.ts", describeTitle: "セキュリティの画面の再認証" },
  { file: "account-application.story.test.ts", describeTitle: "事業所から抜けた後の読み直しまで" },
  {
    file: "account-application.story.test.ts",
    describeTitle: "事業所の設定の送信中の切り替え",
  },
];

const SAME_NAME = null;

const TESTS_CARRIED_BY_PART_TASKS = [
  {
    oldFile: "web/src/company/__tests__/foldkit/Companies.story.test.ts",
    newFile: "web/src/company/__tests__/add-company.story.test.ts",
    names: {
      "追加の送信中は dialog を閉じる要求を捨て、送信の前なら閉じる": SAME_NAME,
      "事業所の作成が想定外の失敗をすると、dialog の中に作成の失敗の文言を出す": SAME_NAME,
    },
  },
  {
    oldFile: "web/src/company/__tests__/foldkit/Companies.story.test.ts",
    newFile: "web/src/membership/__tests__/ownership-transfer.story.test.ts",
    names: {
      "委譲の dialog を閉じて開き直した後に届いた古い一覧は描かない": SAME_NAME,
      "委譲の要求の番号が同じでも、page を離れる前の要求の一覧は描かない":
        "page を作り直した後に届いた、作り直す前の要求の一覧は描かない",
      "閉じる要求 (Esc と閉じるボタン) の後、閉じる animation の間に委譲を押しても、委譲を送らず状態を変えない":
        SAME_NAME,
      "閉じる animation の間に開き直した後に届いた、開く前の古い一覧は描かない": SAME_NAME,
      "委譲の候補を読み、委譲が失敗すると dialog の中に委譲の失敗の文言を出す": SAME_NAME,
      "委譲の候補の取得が想定外の失敗をすると、取得の失敗の状態にする": SAME_NAME,
    },
  },
  {
    oldFile: "web/src/app/__tests__/foldkit/account-company-exclusion.story.test.ts",
    newFile: "web/src/app/__tests__/account-company-exclusion.story.test.ts",
    names: {
      "事業所の切替の送信中は、事業所の追加の「作成する」を押せない": SAME_NAME,
      "事業所の切替の送信中は、オーナーの委譲の「委譲」を押せない": SAME_NAME,
      "所属事業所の画面の追加・抜ける・委譲が送信中の間は、一覧の「切替」の Message が届いても、切替の Command を出さない":
        SAME_NAME,
      "追加・抜ける・委譲が送信中の間は、サイドバーの select を押せない": SAME_NAME,
      "追加の送信中は、所属事業所の一覧の「切替」を押せない": SAME_NAME,
      "事業所の切替の送信中は、事業所の削除の確定の「削除する」を押せない": SAME_NAME,
      "招待の送信中に取消を、取消中に送信を、今までどおり受け付ける": SAME_NAME,
      "保存の送信中に別の事業所を選んでも、選んだ Message は切替の Command を出さず、保存の成功が届けば事業所の状態の読み直しを頼む":
        SAME_NAME,
    },
  },
  {
    oldFile: "web/src/app/__tests__/foldkit/account-application.story.test.ts",
    newFile: "web/src/app/__tests__/account-application.story.test.ts",
    names: {
      "一覧の切替を押すと、現在の事業所の切り替えを送る": SAME_NAME,
      "古い読み直しの結果でも、操作の完了は通知する": SAME_NAME,
      "事業所から抜けるの成功が、別の page へ URL が替わった後に届くと、事業所の状態の読み直しを 1 つ出す":
        SAME_NAME,
      "自分の user id の読み取りが、別の page へ URL が替わった後に届いても、事業所の状態を読み直さない":
        SAME_NAME,
      "事業所の削除の報告を出す前に別の画面へ URL が替わると、事業所の状態を読み直す":
        "一覧へ移った直後に「戻る」で事業所設定へ戻ると、残った事業所の設定になる",
      "削除の dialog を開いているだけで URL が替わっても、事業所の状態を読み直さない": SAME_NAME,
      "読み直しで現在の事業所が変わると、事業所設定の画面を新しい事業所の値で入れ直す": SAME_NAME,
      "読み直しで現在の事業所の名前だけが変わっても、事業所設定の page の状態をそのまま保つ。保存の後の読み直しで、開いている削除の dialog と focus を失わない":
        SAME_NAME,
      "所属が残る事業所の削除の後は、一覧へ移り事業所の状態を読み直す": SAME_NAME,
      "所属が残る事業所の削除の後に URL が替わって画面が替わると、見出しへの focus を 1 回だけ出し、その後の移動では出さない":
        SAME_NAME,
      "所属が残る事業所の削除の後に URL が替わらなかった時は、次の別の移動でも見出しへの focus を出さない":
        "所属が残る事業所の削除の後に一覧でない page へ URL が替わると、その後に一覧を開いても見出しへの focus を出さない",
      "事業所の削除の後の読み直しが失敗すると、削除したが表示の更新に失敗した旨を知らせる":
        SAME_NAME,
      "事業所設定の保存の成功が、別の page へ URL が替わった後に届くと、事業所の状態の読み直しを 1 つ出す":
        SAME_NAME,
      "事業所の削除の失敗が、別の page へ URL が替わった後に届いても、事業所の状態を読み直さない":
        SAME_NAME,
      "事業所設定の page で、現在の事業所が同じまま役割だけが OWNER から ADMIN になる読み直しが届くと、オーナーのみの案内が出て事業所名の入力欄が無くなる":
        SAME_NAME,
    },
  },
] as const satisfies ReadonlyArray<
  Readonly<{ oldFile: string; newFile: string; names: Readonly<Record<string, string | null>> }>
>;

const TEST_FUNCTIONS = new Set(["test", "it"]);

const rootIdentifierOf = (expression: Node): string | undefined => {
  if (isIdentifier(expression)) {
    return expression.text;
  }
  if (isPropertyAccessExpression(expression) || isCallExpression(expression)) {
    return rootIdentifierOf(expression.expression);
  }
  return undefined;
};

const TEMPLATE_HOLE = "{…}";

const titleOf = (call: CallExpression): string | undefined => {
  const [name] = call.arguments;
  if (name === undefined) {
    return undefined;
  }
  if (isStringLiteral(name) || isNoSubstitutionTemplateLiteral(name)) {
    return name.text;
  }
  return isTemplateExpression(name)
    ? name.head.text + name.templateSpans.map((span) => TEMPLATE_HOLE + span.literal.text).join("")
    : undefined;
};

const testNamesIn = (root: Node, withinDescribe?: string): string[] => {
  const names: string[] = [];
  const visit = (node: Node, inside: boolean): void => {
    if (isCallExpression(node)) {
      const caller = rootIdentifierOf(node.expression) ?? "";
      const title = titleOf(node);
      if (inside && TEST_FUNCTIONS.has(caller) && title !== undefined) {
        names.push(title);
      }
      if (caller === "describe" && title !== undefined && title === withinDescribe) {
        node.forEachChild((child) => visit(child, true));
        return;
      }
    }
    node.forEachChild((child) => visit(child, inside));
  };
  visit(root, withinDescribe === undefined);
  return names;
};

const testNamesOfEach = (
  sources: ReadonlyMap<string, string>,
  describeIn: (path: string) => string | undefined = () => undefined,
) =>
  withFixtureProject(sources, async (getSourceFile) => {
    const names = new Map<string, string[]>();
    for (const path of sources.keys()) {
      names.set(path, testNamesIn(await getSourceFile(path), describeIn(path)));
    }
    return names;
  });

const countsOf = (names: readonly string[]) =>
  names.reduce(
    (counts, name) => counts.set(name, (counts.get(name) ?? 0) + 1),
    new Map<string, number>(),
  );

type Renames = Readonly<Record<string, string>>;

const NO_RENAMES: Renames = {};

const missingNames = (
  oldNames: readonly string[],
  newNames: readonly string[],
  renames: Renames = NO_RENAMES,
) => {
  const newCounts = countsOf(newNames);
  return [...countsOf(oldNames.map((name) => renames[name] ?? name))].flatMap(([name, count]) =>
    count > (newCounts.get(name) ?? 0) ? [name] : [],
  );
};

const staleRenames = (
  oldNames: readonly string[],
  newNames: readonly string[],
  renames: Renames,
) => {
  const targets = Object.values(renames);
  return Object.entries(renames).flatMap(([from, to]) => [
    ...(oldNames.includes(from) ? [] : [`旧い file に無い名前を変えている: ${from}`]),
    ...(newNames.includes(from) ? [`変えた旧い名前が新しい file に残っている: ${from}`] : []),
    ...(oldNames.includes(to) ? [`変えた先が旧い file の名前と同じ: ${to}`] : []),
    ...(targets.filter((target) => target === to).length > 1
      ? [`2 つ以上の旧い名前を 1 つの名前に変えている: ${to}`]
      : []),
  ]);
};

const namesOfOldAndNew = (oldSource: string, newSource: string, describeTitle?: string) =>
  testNamesOfEach(
    new Map([
      ["old.test.ts", oldSource],
      ["new.test.ts", newSource],
    ]),
    (path) => (path === "old.test.ts" ? describeTitle : undefined),
  ).then((names) => ({
    oldNames: names.get("old.test.ts") ?? [],
    newNames: names.get("new.test.ts") ?? [],
  }));

const testNamesMissingFrom = async (
  oldSource: string,
  newSource: string,
  renames: Renames = NO_RENAMES,
  describeTitle?: string,
) => {
  const { oldNames, newNames } = await namesOfOldAndNew(oldSource, newSource, describeTitle);
  return missingNames(oldNames, newNames, renames);
};

const staleRenamesFor = async (oldSource: string, newSource: string, renames: Renames) => {
  const { oldNames, newNames } = await namesOfOldAndNew(oldSource, newSource);
  return staleRenames(oldNames, newNames, renames);
};

const namesCarriedElsewhere = (oldFile: string, newFile: string): ReadonlySet<string> =>
  new Set(
    TESTS_CARRIED_BY_PART_TASKS.filter(
      (carried) => carried.oldFile === oldFile && carried.newFile !== newFile,
    ).flatMap(({ names }) => Object.keys(names)),
  );

const RENAMED_IN_EFFECT_UI: Readonly<Record<string, Renames>> = {
  "web/src/account/__tests__/Profile.story.test.ts": {
    "唯一の OWNER の事業所があると中断し、文言を出す":
      "唯一の OWNER の事業所があると中断し、dialog を閉じて文言を退会の欄に渡す",
  },
  "web/src/account/__tests__/Security.scene.test.ts": {
    "dialog を閉じる操作の後、閉じる animation が終わるまで中身を描き、終わると消す":
      "dialog を閉じる操作の後、dialog の題名は消え、「有効にする」が残る",
  },
  "web/src/account/__tests__/Security.story.test.ts": {
    "%s の後、閉じる animation の間に送った submit は、無効化を送らず状態を変えない":
      "%s の後は、コードの入力と送信の button が消え、無効化を送らない",
    "閉じ終わると入力は残らず、開き直すと空の入力で始まる":
      "コードを打って閉じた後に開き直すと、空の入力で始まる",
    "dialog の表示に失敗して閉じた状態へ戻ると、入力は残らず、submit は無効化を送らない":
      "dialog を開いたまま page を作り直すと、入力は残らず、無効化を送らない",
    "無効化に成功して閉じる animation の間に開き直すと、前の結果をそこで報告して読み直し、後の閉じ終わりで出し直さない":
      "無効化に成功して閉じる animation の間に開き直しても、読み直しは前の結果の 1 回だけ出し、閉じても出し直さない",
    "削除できると、dialog が閉じ切ってから一覧と MFA を読み直し、読めたら削除した旨を知らせる":
      "削除できると、dialog が閉じ始めた時に一覧と MFA を読み直し、読めたら削除した旨を知らせる",
  },
  "web/src/company/__tests__/add-company.story.test.ts": {
    "作成の成功は、dialog が閉じ終わるまで入力を残して報告せず、閉じ終わりに 1 回だけ報告して入力を消す":
      "作成の成功は、dialog が閉じ始める時に 1 回だけ報告し、入力は閉じ終わるまで残して閉じ終わりに消す",
    "送信の途中で dialog の要素が無くなっても、作成の成功を捨てずにその場で報告する":
      "送信の途中で閉じ終わりの知らせが届いても、作成の成功を捨てずにその場で報告する",
    "送信中に dialog の要素が無くなった後に失敗の応答が届いても、次の開くボタンは dialog を開く":
      "送信に失敗した dialog を閉じても、次の開くボタンは dialog を開く",
    "閉じる途中の dialog が %s で閉じた状態へ戻ると、そこで報告する":
      "閉じる途中の dialog が page ごと無くなっても、作成の成功は親に届いている",
    "開いている dialog の要素が無くなると、入力を残さず閉じた状態へ戻る":
      "dialog を開いたまま page を作り直すと、入力を残さず閉じた状態で始まる",
    "閉じる途中で開き直すと、前の結果を開く時に報告し、後の閉じ終わりで出し直さない":
      "閉じる途中で開き直しても、前の結果を報告し直さず、後の閉じ終わりでも出し直さない",
    "dialog の表示に失敗して閉じた状態へ戻ると、入力は残らず、submit は作成を送らない":
      "dialog が閉じた状態へ戻ると、入力は残らず、submit は作成を送らない",
    "送信中に dialog の表示に失敗しても、応答を待ち、成功をその場で報告する":
      "送信中に閉じる要求が届いても、応答を待ち、成功をその場で報告する",
    "要求の番号が同じでも、page を離れる前の要求の失敗は、送信中の form に失敗を出さない":
      "page を作り直した後に届いた、作り直す前の要求の失敗は、送信中の form に失敗を出さない",
  },
  "web/src/company/__tests__/company-deletion.story.test.ts": {
    "削除できると、dialog が閉じ切ってから 1 回だけ削除した旨を報告する":
      "削除できると、dialog が閉じ始めた時に 1 回だけ削除した旨を報告する",
    "削除が拒まれると、dialog が閉じ切ってから文言を error で通知する":
      "削除が拒まれると、dialog が閉じ始めた時に文言を error で通知する",
  },
  "web/src/mfa/__tests__/mfa-disabling.story.test.ts": {
    "dialog を閉じ、無効にしたことを伝えて、MFA の見出しへ focus を移す":
      "dialog を閉じ始め、無効にしたことを伝える",
  },
  "web/src/mfa/__tests__/mfa-enrollment.story.test.ts": {
    "dialog が見えている間に有効化が通ると、リカバリーコードを出し、閉じ終わるまで報告しない":
      "dialog が見えている間に有効化が通ると、リカバリーコードを出し、閉じ始めるまで報告しない",
    "リカバリーコードを出している dialog の要素が無くなると、有効にしたことをそこで報告する":
      "リカバリーコードを出している dialog への閉じる要求で、有効にしたことを 1 回だけ報告する",
    "有効化の途中で dialog の要素が無くなっていた時は、有効にしたことをその場で報告する":
      "有効化の途中の閉じる要求は受けず、通った後の閉じる要求で有効にしたことを報告する",
    "「控えたので閉じる」で閉じ終わると、有効にしたことを伝え、リカバリーコードを手放し、MFA の見出しへ focus を移す":
      "「控えたので閉じる」を押すと有効にしたことを伝え、閉じ終わるとリカバリーコードを手放す",
  },
  "web/src/passkey/__tests__/passkey-settings.story.test.ts": {
    "削除できると、dialog が閉じ切ってから親に読み直しを頼む":
      "削除できると、dialog が閉じ始めた時に親に読み直しを頼む",
    "見つからずに失敗すると、dialog が閉じ切ってから再読み込みを促す文言を error で知らせる":
      "見つからずに失敗すると、dialog が閉じ始めた時に再読み込みを促す文言を error で知らせる",
    "削除の途中で session が切れると、dialog が閉じ切ってからログインし直しを頼む":
      "削除の途中で session が切れると、dialog が閉じ始めた時にログインし直しを頼む",
  },
  "web/src/shared/__tests__/dialog-view.test.ts": {
    "Option と配列と入れ子の Submodel の中にある、開いた dialog を放す":
      "page の子を外すと、入れ子・配列の行・条件つきで描いた開いた dialog は、portal も背景を押せなくする層も残さない",
    "閉じる animation の途中の dialog も放す":
      "閉じた直後に page を離れても、dialog の portal も背景を押せなくする層も残らない",
    "閉じた後の報告を持つ dialog も放す":
      "閉じる要求で報告を出した後に page を離れても、報告は親に届いたまま、dialog は何も残さない",
    "閉じている dialog と、dialog を持たない値には何も出さない":
      "閉じている dialog は portal を描かず、page を離れても報告を出さない",
    "閉じる animation の途中で報告を持つ dialog が、Option と配列の中にあれば残っている":
      "条件つきで描いた dialog と配列の行の dialog の報告は、閉じる要求の時に親へ届き、page を離れた後も親に残る",
    "開いたまま報告を持つ dialog があれば残っている":
      "報告は閉じる要求の update で親へ届き、page を離れても増えも減りもしない",
    "報告を持たない dialog と、dialog を持たない値には残っていない":
      "報告を出さずに閉じた dialog と、何もしない page は、親へ報告を届けない",
    "報告を返す batch は、CloseDialog の Command を名前と引数のまま 1 つ出す":
      "閉じ終わりの Command は、returnFocusToOpener なら無く、moveFocusTo なら focusTarget を 1 つだけ出す",
    "moveFocusTo で報告を置くと、CloseDialog の Effect が dialog を閉じた後に、行き先の要素へ focus を移す":
      "moveFocusTo で閉じると、閉じる要求の時には focus を動かさず、閉じ終わりの時に行き先の見出しへ移す",
    "returnFocusToOpener で報告を置くと、CloseDialog の Effect は dialog を閉じるだけで、行き先を探さない":
      "returnFocusToOpener で閉じると、閉じ終わりに見出しへ focus を移さない",
    "報告を置かずに閉じた時は、CloseDialog の Effect を包まず、行き先を探さない":
      "報告を出さずに閉じた時は、閉じ終わりに見出しへ focus を移さず、報告も出さない",
  },
  "web/src/shared/__tests__/confirmation-dialog.test.ts": {
    "送信の結果で閉じる時は、閉じる animation の間も送信中のまま、閉じ終わりに報告を 1 回だけ返す":
      "送信の結果で閉じる時は、閉じ始めに報告を 1 回だけ返し、閉じ終わるまで送信中として数える",
    "閉じる animation の途中に開き直すと、前の報告をその時に 1 回返し、新しい対象で確認中になる":
      "閉じる途中に開き直しても前の報告をもう一度返さず、新しい対象で確認中になる",
    "確認中の dialog の表示に失敗すると、閉じた状態へ戻り、下書きは残らない":
      "閉じる途中に開き直した後に前の閉じ終わりの知らせが届いても、確認中のまま新しい対象と下書きを保つ",
    "送信中の dialog の表示に失敗しても送信中のまま応答を待ち、応答で閉じた状態へ戻して報告を返す":
      "送信中に閉じ終わりの知らせが届いても送信中のまま応答を待ち、応答で報告を返して閉じかけへ移り、閉じ終わると閉じた状態へ戻る",
    "Option と配列の中の model に入れ子になった、開いている dialog と閉じる途中の dialog の資源を放す":
      "開いている確認の dialog と、結果で閉じた直後の確認の dialog は、page を離れると portal も背景を押せなくする層も残さない",
    "閉じる途中で報告を持つ確認の dialog があれば、入れ子の中でも残っているとみなす":
      "結果で閉じた確認の dialog の報告は、閉じ終わる前に page を離れても親に届いている",
    "報告を持たない確認の dialog と、確認の dialog を持たない値には残っていない":
      "取消で閉じた確認の dialog、送信中のままの確認の dialog、開かなかった page は、page を離れても親へ報告を届けない",
    "閉じ終わりに閉じた状態へ移る batch は、CloseDialog の Command を名前と引数のまま 1 つ出す":
      "閉じ終わりに閉じた状態へ移る時は、moveFocusTo なら focusTarget の Command を 1 つだけ出し、returnFocusToOpener なら出さない",
    "moveFocusTo で閉じると、CloseDialog の Effect が dialog を閉じた後に、行き先の要素へ focus を移す":
      "moveFocusTo で閉じると、閉じ終わりの時に行き先の見出しへ focus を移す",
    "returnFocusToOpener で閉じると、CloseDialog の Effect は dialog を閉じるだけで、行き先を探さない":
      "returnFocusToOpener で閉じると、閉じ終わりに見出しへ focus を移さない",
    "行き先の要素が無くても、CloseDialog の Effect は失敗せず、結果の Message を返す":
      "行き先の見出しが無くても、閉じ終わりの focus の Command は失敗せず、閉じた状態へ移る",
  },
  "web/src/shared/__tests__/dialog-view.types.test.ts": {
    "house の Dialog.init が作る dialog は、開閉の animation を持つ (渡せないことは typecheck で検査する)":
      "house の dialogView が描く dialog は、開閉の animation の class を持つ (外す option を渡せないことは typecheck で検査する)",
  },
};

const oldTestFiles = repoFiles(FOLDKIT_TESTS_GLOB);

const effectUiTestFiles = new Set(repoFiles(":(glob)web/**/__tests__/*.test.ts"));

const newFileOf = (oldFile: string) => oldFile.replace(FOLDKIT_TESTS_DIRECTORY, "/__tests__/");

const isBeingFilledByPageTasks = (oldFile: string) =>
  PAIRS_BEING_FILLED_BY_PAGE_TASKS.some((name) => oldFile.endsWith(`/${name}`));

const carriedOverPairs = oldTestFiles
  .map((oldFile) => ({ oldFile, newFile: newFileOf(oldFile) }))
  .filter(({ newFile }) => effectUiTestFiles.has(newFile))
  .filter(({ oldFile }) => !isBeingFilledByPageTasks(oldFile));

const readRepoFile = (file: string) => readFileSync(join(REPO_ROOT, file), "utf8");

describe("旧い試験の名前の比べ方", () => {
  const OLD_SOURCE = `
    import { describe, expect, test, it } from "bun:test";
    describe("まとまり", () => {
      test("1 本目", () => {});
      it("2 本目", () => {});
      test.each([1, 2])("each の %s 本目", () => {});
      test.each([1])(\`template の名前\`, () => {});
    });
  `;

  test("新しい file が旧い file の test の名前を 1 つ消すと、消えた名前を返す", async () => {
    const newSource = OLD_SOURCE.replace('test("1 本目", () => {});', "");
    expect(await testNamesMissingFrom(OLD_SOURCE, newSource)).toEqual(["1 本目"]);
  });

  test("it・test.each・template literal の名前も、消えたら返す", async () => {
    const newSource = OLD_SOURCE.replace('it("2 本目", () => {});', "")
      .replace('test.each([1, 2])("each の %s 本目", () => {});', "")
      .replace("test.each([1])(`template の名前`, () => {});", "");
    expect(await testNamesMissingFrom(OLD_SOURCE, newSource)).toEqual([
      "2 本目",
      "each の %s 本目",
      "template の名前",
    ]);
  });

  test("変数を埋めた template literal の名前も、変数の場所を伏せた形で比べ、消えたら返す", async () => {
    const generated = `for (const label of labels) { test(\`\${label}が失敗すると、\${label}の失敗になる\`, () => {}); }`;
    expect(await testNamesMissingFrom(generated, "")).toEqual(["{…}が失敗すると、{…}の失敗になる"]);
    expect(await testNamesMissingFrom(generated, generated.replaceAll("label", "kind"))).toEqual(
      [],
    );
  });

  test("describe を指すと、その describe の中の名前だけを比べる", async () => {
    const nested = `
      describe("外", () => {
        test("外の名前", () => {});
        describe("内", () => { test("内の名前", () => {}); });
      });
    `;
    expect(await testNamesMissingFrom(nested, "", NO_RENAMES, "内")).toEqual(["内の名前"]);
  });

  test("同じ名前の test が 2 本あるうち 1 本を消しても、消えたと返す", async () => {
    const twice = 'test("同名", () => {}); test("同名", () => {});';
    expect(await testNamesMissingFrom(twice, 'test("同名", () => {});')).toEqual(["同名"]);
  });

  test("名前がすべて残っていれば、何も返さない", async () => {
    expect(
      await testNamesMissingFrom(OLD_SOURCE, `${OLD_SOURCE}\ntest("足した", () => {});`),
    ).toEqual([]);
  });

  test("表で変えた名前は、変えた先の名前が新しい file に在れば、消えたと返さない", async () => {
    const newSource = OLD_SOURCE.replace('test("1 本目", () => {});', 'test("一本目", () => {});');
    expect(await testNamesMissingFrom(OLD_SOURCE, newSource, { "1 本目": "一本目" })).toEqual([]);
  });

  test("表で変えた名前は、変えた先の名前が新しい file に無ければ、変えた先の名前を返す", async () => {
    const newSource = OLD_SOURCE.replace('test("1 本目", () => {});', "");
    expect(await testNamesMissingFrom(OLD_SOURCE, newSource, { "1 本目": "一本目" })).toEqual([
      "一本目",
    ]);
  });

  test("表の項目が、旧い file に無い名前、新しい file に残る旧い名前、旧い名前と同じ先、2 つから 1 つへの変更なら、その項目を返す", async () => {
    const oldSource = 'test("甲", () => {}); test("乙", () => {}); test("丙", () => {});';
    const newSource = 'test("甲", () => {}); test("丁", () => {});';
    expect(
      await staleRenamesFor(oldSource, newSource, { 無い名前: "戊", 甲: "己", 乙: "丁", 丙: "丁" }),
    ).toEqual([
      "旧い file に無い名前を変えている: 無い名前",
      "変えた旧い名前が新しい file に残っている: 甲",
      "2 つ以上の旧い名前を 1 つの名前に変えている: 丁",
      "2 つ以上の旧い名前を 1 つの名前に変えている: 丁",
    ]);
    expect(await staleRenamesFor(oldSource, newSource, { 乙: "甲" })).toEqual([
      "変えた先が旧い file の名前と同じ: 甲",
    ]);
  });

  test("表の項目がどれも使われていれば、何も返さない", async () => {
    const oldSource = 'test("甲", () => {}); test("乙", () => {});';
    const newSource = 'test("甲", () => {}); test("丁", () => {});';
    expect(await staleRenamesFor(oldSource, newSource, { 乙: "丁" })).toEqual([]);
  });
});

describe("Foldkit の試験から effect/ui の試験への引き継ぎ", () => {
  test("旧い試験と新しい試験が両方ある組が、1 組以上ある", () => {
    expect(carriedOverPairs.length).toBeGreaterThan(0);
  });

  test("途中の組の表は、旧い file と新しい file が両方在る行だけを持つ", () => {
    expect(
      PAIRS_BEING_FILLED_BY_PAGE_TASKS.filter(
        (name) =>
          !oldTestFiles.some(
            (oldFile) => oldFile.endsWith(`/${name}`) && effectUiTestFiles.has(newFileOf(oldFile)),
          ),
      ),
    ).toEqual([]);
  });

  test("途中の組から引き継いだ describe の表は、途中の組の行だけを持つ", () => {
    expect(
      DESCRIBES_CARRIED_BY_PAGE_TASKS.filter(
        ({ file }) => !PAIRS_BEING_FILLED_BY_PAGE_TASKS.includes(file),
      ),
    ).toEqual([]);
  });

  test("途中の組から引き継いだ describe の test の名前は、どれも対の新しい file に在る", async () => {
    const problems = await Promise.all(
      DESCRIBES_CARRIED_BY_PAGE_TASKS.flatMap(({ file, describeTitle }) =>
        oldTestFiles
          .filter((oldFile) => oldFile.endsWith(`/${file}`))
          .map(async (oldFile) => {
            const newFile = newFileOf(oldFile);
            const { oldNames, newNames } = await namesOfOldAndNew(
              readRepoFile(oldFile),
              readRepoFile(newFile),
              describeTitle,
            );
            return [
              ...(oldNames.length === 0 ? [`${oldFile} に describe が無い: ${describeTitle}`] : []),
              ...missingNames(oldNames, newNames).map((name) => `${newFile} に無い: ${name}`),
            ];
          }),
      ),
    );
    expect(problems.flat()).toEqual([]);
  });

  test("部品のタスクが引き継いだ test は、旧い file に在り、移した先の file に在る", async () => {
    const names = await testNamesOfEach(
      new Map(
        TESTS_CARRIED_BY_PART_TASKS.flatMap(({ oldFile, newFile }) =>
          [oldFile, newFile].map((file) => [file, readRepoFile(file)] as const),
        ),
      ),
    );
    expect(
      TESTS_CARRIED_BY_PART_TASKS.flatMap(({ oldFile, newFile, names: carried }) => [
        ...missingNames(Object.keys(carried), names.get(oldFile) ?? []).map(
          (name) => `${oldFile} に無い: ${name}`,
        ),
        ...missingNames(
          Object.entries(carried).map(([oldName, newName]) => newName ?? oldName),
          names.get(newFile) ?? [],
        ).map((name) => `${newFile} に無い: ${name}`),
      ]),
    ).toEqual([]);
  });

  test("旧い file の test の名前は、どれも対の新しい file に在る", async () => {
    const sources = new Map(
      carriedOverPairs.flatMap(({ oldFile, newFile }) => [
        [oldFile, readRepoFile(oldFile)] as const,
        [newFile, readRepoFile(newFile)] as const,
      ]),
    );
    const names = await testNamesOfEach(sources);
    expect(
      carriedOverPairs.flatMap(({ oldFile, newFile }) =>
        missingNames(
          (names.get(oldFile) ?? []).filter(
            (name) => !namesCarriedElsewhere(oldFile, newFile).has(name),
          ),
          names.get(newFile) ?? [],
          RENAMED_IN_EFFECT_UI[newFile],
        ).map((name) => `${newFile} に無い: ${name}`),
      ),
    ).toEqual([]);
  });

  test("名前を変えた表の項目は、どれも対の file で使われている", async () => {
    const pairs = carriedOverPairs.filter(({ newFile }) => newFile in RENAMED_IN_EFFECT_UI);
    expect(pairs.map(({ newFile }) => newFile).toSorted()).toEqual(
      Object.keys(RENAMED_IN_EFFECT_UI).toSorted(),
    );
    const names = await testNamesOfEach(
      new Map(
        pairs.flatMap(({ oldFile, newFile }) => [
          [oldFile, readRepoFile(oldFile)] as const,
          [newFile, readRepoFile(newFile)] as const,
        ]),
      ),
    );
    expect(
      pairs.flatMap(({ oldFile, newFile }) =>
        staleRenames(
          names.get(oldFile) ?? [],
          names.get(newFile) ?? [],
          RENAMED_IN_EFFECT_UI[newFile] ?? NO_RENAMES,
        ).map((problem) => `${newFile}: ${problem}`),
      ),
    ).toEqual([]);
  });
});
