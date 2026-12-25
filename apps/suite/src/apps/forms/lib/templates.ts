// AUTHORED-BY Claude Opus 5.6
import {
  addQuestion,
  type FieldDescriptor,
  type FormModel,
  literal,
  newForm,
  newQuestion,
  type QuestionType,
} from "./questions";

type Ask = [type: QuestionType, label: string, more?: Partial<FieldDescriptor>];
const choices = (...values: string[]) => ({
  options: values.map((value) => ({ value, termType: "Literal" as const })),
});
const required = { minCount: 1 };
const planets = {
  options: [{ ...literal("Mercury"), right: true as const }, literal("Venus"), literal("Mars")],
};

/** Build a form from its questions. Ids are made here so that every copy asks its own questions. */
export function buildForm(
  shape: string,
  about: { label: string; description?: string },
  questions: readonly Ask[],
  id: () => string = () => crypto.randomUUID(),
): FormModel {
  let form: FormModel = { ...newForm(shape), ...about };
  for (const [type, label, more] of questions)
    form = addQuestion(form, { ...newQuestion(id(), type), label, ...more });
  return form;
}

export interface FormTemplate {
  id: string;
  name: string;
  about: string;
  build(shape: string): FormModel;
}
export const templates: readonly FormTemplate[] = [
  {
    id: "blank",
    name: "Blank form",
    about: "Start with one empty question",
    build: (shape) => addQuestion(newForm(shape), newQuestion(crypto.randomUUID())),
  },
  {
    id: "rsvp",
    name: "Event RSVP",
    about: "Who is coming, and what they need",
    build(shape) {
      const group = `${shape.split("#")[0]}#section-needs`;
      const form = buildForm(
        shape,
        { label: "Event RSVP", description: "Let us know if you can make it." },
        [
          ["choice", "Can you come?", { ...required, ...choices("Yes", "No", "Not sure yet") }],
          ["text", "Your name", required],
          ["integer", "How many of you?", { group, minInclusive: 1, maxInclusive: 20 }],
          [
            "choices",
            "Anything you don't eat?",
            { group, other: true, ...choices("Meat", "Fish", "Dairy", "Gluten", "Nuts") },
          ],
          ["multiline", "Anything else we should know?", { group }],
        ],
      );
      // Someone who can't come isn't asked what they eat.
      const when = {
        question: form.fields[0]?.path as string,
        answers: ["Yes", "Not sure yet"],
      };
      return {
        ...form,
        thanks: "Thanks for letting us know!",
        groups: [{ iri: group, label: "If you're coming", order: 0, when }],
      };
    },
  },
  {
    id: "feedback",
    name: "Feedback",
    about: "A score, what worked and what didn't",
    build: (shape) =>
      buildForm(shape, { label: "How did we do?", description: "It takes about a minute." }, [
        ["scale", "Overall, how was it?", { ...required, description: "1 is poor, 5 is great." }],
        ["multiline", "What worked well?"],
        ["multiline", "What should we change?"],
        ["boolean", "Would you come again?"],
      ]),
  },
  {
    id: "quiz",
    name: "Quiz",
    about: "Questions with right answers, marked for you",
    build(shape) {
      const form = buildForm(shape, { label: "Quiz", description: "How much do you know?" }, [
        ["text", "Your name", required],
        ["choice", "Which planet is closest to the sun?", planets],
        ["boolean", "Sound travels faster than light.", { right: ["false"] }],
        ["integer", "How many minutes are there in two hours?", { right: ["120"], marks: 2 }],
      ]);
      return { ...form, quiz: { shown: true } };
    },
  },
  {
    id: "signup",
    name: "Sign-up sheet",
    about: "Names, times and jobs",
    build: (shape) =>
      buildForm(shape, { label: "Sign-up sheet", description: "Choose when you can help." }, [
        ["text", "Your name", required],
        [
          "choices",
          "When can you help?",
          { ...required, ...choices("Morning", "Afternoon", "Evening") },
        ],
        ["choice", "What would you like to do?", choices("Set up", "Welcome people", "Tidy up")],
        ["text", "Phone or email", { description: "Only used to reach you about this." }],
      ]),
  },
];
