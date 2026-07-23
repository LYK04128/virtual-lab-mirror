import { Annotation } from "@langchain/langgraph";

export const TutorGraphState = Annotation.Root({
  request: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => ({}),
  }),

  session: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => ({}),
  }),

  route: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => ({}),
  }),

  task: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => ({}),
  }),

  concept: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => ({}),
  }),

  lab: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => ({}),
  }),

  learner: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => ({}),
  }),

  controller: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => ({}),
  }),

  dialogue: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => ({}),
  }),

  assessment: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => ({}),
  }),

  executableRoadmap: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => [],
  }),

  routeVersion: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => 1,
  }),

  experimentAdapter: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => ({}),
  }),

  measurementToolContract: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => ({}),
  }),

  output: Annotation({
    reducer: (_oldValue, newValue) => newValue,
    default: () => ({}),
  }),

  trace: Annotation({
    reducer: (oldValue, newValue) => ({
      ...(oldValue || {}),
      ...(newValue || {}),
    }),
    default: () => ({}),
  }),
});
