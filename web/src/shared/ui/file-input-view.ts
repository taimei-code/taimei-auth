import { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Upload } from "lucide";

import { isSubmitting, type Submission } from "../submission";
import { iconView, spinnerView } from "./icon-view";

export type FileInputViewConfig<M> = Readonly<{
  id: string;
  label: string;
  submittingLabel: string;
  accept: string;
  describedBy: string;
  submission: Submission;
  onSelect: (files: ReadonlyArray<File>) => M;
}>;

export const fileInputView = <M>(h: Html.H<M>, config: FileInputViewConfig<M>): View.Element<M> => {
  const submitting = isSubmitting(config.submission);
  return View.build(h.div.class("relative"), [
    h.input
      .id(config.id)
      .attrs({
        name: config.id,
        type: "file",
        accept: config.accept,
        "aria-describedby": config.describedBy,
      })
      .class("peer sr-only")
      .disabled(submitting)
      .value("")
      .on("change", ({ files }) => config.onSelect(files)),
    View.build(
      h.label
        .attr("for", config.id)
        .class(
          "inline-flex min-h-target cursor-pointer items-center gap-2 rounded-sm text-sm text-primary hover:underline peer-focus-visible:ring-2 peer-focus-visible:ring-ring [&_svg]:size-4",
        ),
      submitting ? [spinnerView(h), config.submittingLabel] : [iconView(h, Upload), config.label],
    ),
  ]);
};
