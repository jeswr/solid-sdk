// AUTHORED-BY Claude Opus 5.6
import type { StorageClient } from "@jeswr/storage-client";
import { longDay, PEOPLE, shortDay, storyDates } from "@/lib/demo-pod/story/facts";
import type { FormAccessControl } from "../lib/data/access";
import { discard, type FormsStore, writeAnswer } from "../lib/data/store";
import { answersFolder } from "../lib/form-url";
import { asked, type FormModel, type FormValue } from "../lib/questions";
import { buildForm } from "../lib/templates";

interface Sample {
  name: string;
  form: FormModel;
  open: boolean;
  answers: { from?: string; values: (FormValue | FormValue[] | undefined)[] }[];
}
/** Two forms from Alice's story, with fictional answers in the order the questions are asked. */
function samples(now: number): Sample[] {
  const { openDay, review } = storyDates(now);
  const options = (...values: string[]) => ({
    options: values.map((value) => ({ value, termType: "Literal" as const })),
  });
  let id = 0;
  const next = () => `demo-${++id}`;
  return [
    {
      name: "open-day-helpers",
      open: true,
      form: buildForm(
        "https://alice.demo.pod/forms/open-day-helpers.ttl#form",
        {
          label: "Can you help at the open day?",
          description: `Little Lantern garden opens its gate to everyone on ${longDay(openDay)}. Tell us when you can lend a hand.`,
        },
        [
          ["text", "Your name", { minCount: 1 }],
          [
            "choices",
            "When can you help?",
            {
              minCount: 1,
              ...options(
                "Setting up, 8 to 10",
                "Morning, 10 to 1",
                "Afternoon, 1 to 4",
                "Tidying up, 4 to 5",
              ),
            },
          ],
          [
            "choice",
            "What would you like to do?",
            options("Welcome people", "Run the plant stall", "Tea and cake", "Anything"),
          ],
          ["boolean", "Can you bring a gazebo or a table?"],
          [
            "multiline",
            "Anything we should know?",
            { description: "Allergies, access needs, a lift." },
          ],
        ],
        next,
      ),
      answers: [
        {
          from: PEOPLE.alex.webId,
          values: [
            "Alex Fern",
            ["Setting up, 8 to 10", "Morning, 10 to 1"],
            "Run the plant stall",
            true,
            "I have two trestle tables and a van.",
          ],
        },
        {
          values: [
            "Priya",
            ["Afternoon, 1 to 4"],
            "Tea and cake",
            false,
            "I'll bake a lemon drizzle. No nuts.",
          ],
        },
        {
          from: PEOPLE.dana.webId,
          values: [
            "Dana Finch",
            ["Setting up, 8 to 10", "Morning, 10 to 1", "Afternoon, 1 to 4", "Tidying up, 4 to 5"],
            "Welcome people",
            true,
          ],
        },
      ],
    },
    {
      name: "design-review-feedback",
      open: false,
      form: buildForm(
        "https://alice.demo.pod/forms/design-review-feedback.ttl#form",
        {
          label: "Harbour Map design review",
          description: `A quick look back before the review on ${shortDay(review)}. It takes about a minute.`,
        },
        [
          [
            "scale",
            "How ready does the map feel?",
            {
              minCount: 1,
              minInclusive: 1,
              maxInclusive: 5,
              description: "1 is not yet, 5 is ship it.",
            },
          ],
          ["multiline", "What works well?"],
          ["multiline", "What would you change first?"],
        ],
        next,
      ),
      answers: [
        {
          from: PEOPLE.sam.webId,
          values: [4, "The ferry times are finally readable.", "Labels still overlap on my phone."],
        },
        {
          from: PEOPLE.bob.webId,
          values: [5, "The new colours. You can tell the quays apart at a glance."],
        },
      ],
    },
  ];
}

/** Fill the demo's empty forms folder. A demo somebody has already used is left as it is. */
export async function seedForms({
  storage,
  store,
  access,
  fresh,
}: {
  storage: StorageClient;
  store: FormsStore;
  access: FormAccessControl;
  fresh: boolean;
}): Promise<void> {
  const old = `${store.formsFolder}demo.json`;
  let made: FormModel[] = [];
  if (fresh)
    // Removed again at the end, so that a page closed half way starts over next time.
    await storage.create(store.formsFolder, '{"forms":[]}', {
      name: "demo.json",
      contentType: "application/json",
    });
  else {
    // Earlier demos kept their forms in one file that this version does not read. Carry over the
    // ones a visitor made.
    try {
      const file = await (await storage.read(old, { maxBytes: 4 * 1024 * 1024 })).text();
      made = (JSON.parse(file).forms as FormModel[]).filter(
        ({ shape }) => !/\/(book-club|feedback)\.ttl#form$/.test(shape),
      );
    } catch {
      return;
    }
  }
  for (const { name, form, open, answers } of samples(Date.now())) {
    const url = `${store.formsFolder}${name}.ttl`;
    if (!fresh) await store.remove({ url, etag: null, modified: null, model: form });
    const { model } = await store.create(form, name);
    // The answers folder is made by opening the form, as it is for a real one.
    await access.open(model.shape, { kind: "anyone" });
    const folder = answersFolder(model.shape);
    for (const [index, { from, values }] of answers.entries()) {
      const file = `answer-${index + 1}.ttl`;
      const given = Object.fromEntries(
        asked(model).flatMap(({ key }, at) =>
          values[at] === undefined ? [] : [[key, values[at]]],
        ),
      ) as Record<string, FormValue | FormValue[]>;
      const { body } = await writeAnswer(model, `${folder}${file}#response`, given, from);
      await storage.create(folder, body, { name: file, contentType: "text/turtle" });
    }
    if (!open) await access.close(model.shape);
  }
  for (const form of made) {
    const { editVersion: _version, ...model } = form as FormModel & { editVersion?: unknown };
    const fields = model.fields.map(
      ({ maxLength: _most, ...field }: { maxLength?: number } & FormModel["fields"][number]) =>
        field,
    );
    // One that cannot be carried over must not keep the demo from opening.
    await store.create({ ...model, fields }).catch(() => undefined);
  }
  await discard(storage, old);
}
