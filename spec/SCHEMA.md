# Lesson data format

Each lesson is a JSON file in [content/lessons](../content/lessons). The [TypeScript model](../src/model.ts) defines the data consumed by the application. The [curriculum manifest](../course/curriculum.json) provides the lesson order and prerequisite map.

- Lessons use stable IDs such as `L01`. Scored exercises use IDs such as `L01-E01` and review variants use IDs such as `L01-R01`. Exercises link to lesson skill IDs. A lesson's `checkpoint` lists the exercises used to measure readiness.
- Lessons contain objectives, mentor explanations, executable examples and their expected results, reference entries, exercises, notes, and a summary. Examples retain their Python source and literal output.
- Each exercise contains a prompt, format, grading definition, hints, and feedback. The `solutions` map is delivered in separate chunks and loaded upon explicit reveal.
- Fixed grades use a canonical answer or zero-based option indices. Python grades may compare output, final state, a return value, or an expected exception. Test cases can pass `args` and `kwargs` and compare changes using `$args` or `$kwargs`. JSON arrays mean Python lists by default. Explicit tuple, set and NumPy array values use `{"$tuple":[...]}`, `{"$set":[...]}`, and `{"$ndarray":[...]}`.
- The [English overlays](../content/en) translate presentation fields while sharing IDs, executable code, expected results and grading rules with the canonical lessons. Choice labels retain their original numeric positions.

The browser and the curriculum validator share the [Python evaluator](../src/runtime/executor.py). Use `npm run validate:course` to check examples and answers in real Python and `npm run validate:localization` to check English overlay coverage.
