import { ok as ensure } from "node:assert";
import { argv } from "node:process";
import { ciStep, fieldOf } from "./ci-script";
import { type Change, readChanges, type Repair, repairOf } from "./dependabot-repair";
import { repairRefusalOf } from "./dependabot-repair-check";
import {
  githubGraphql,
  type GitHubRepository,
  githubRepository,
  runnerRepository,
  textOf,
} from "./github";

const CREATE_COMMIT = `mutation ($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) { commit { oid } }
}`;

const TITLE_PREFIX = /^\w+(?:\([^)]*\))?: /;

export const commitRepair = async (
  github: GitHubRepository,
  graphql: typeof githubGraphql,
  repository: string,
  { head, branch, title }: Repair,
  changes: ReadonlyArray<Change>,
) => {
  const refusal = await repairRefusalOf(github, head, changes);
  ensure(refusal === "", refusal);
  const data = await graphql(CREATE_COMMIT, {
    input: {
      branch: { repositoryNameWithOwner: repository, branchName: branch },
      expectedHeadOid: head,
      message: { headline: `fix(deps): ${title.replace(TITLE_PREFIX, "")} に code を合わせる` },
      fileChanges: {
        additions: changes
          .filter(({ status }) => status !== "deleted")
          .map(({ path, content }) => ({
            path,
            contents: content.toString("base64"),
          })),
        deletions: changes
          .filter(({ status }) => status === "deleted")
          .map(({ path }) => ({ path })),
      },
    },
  });
  return textOf(fieldOf(fieldOf(data, "createCommitOnBranch"), "commit"), "oid");
};

export const COMMIT_REPAIR = ciStep({
  receives: { GITHUB_TOKEN: "required", REPAIR: "required" },
  returns: ["commit"],
});

if (import.meta.main) {
  await COMMIT_REPAIR.run(async ({ REPAIR }) => ({
    commit: await commitRepair(
      githubRepository(),
      githubGraphql,
      runnerRepository(),
      repairOf(REPAIR),
      await readChanges(argv[2]),
    ),
  }));
}
