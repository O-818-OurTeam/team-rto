/**
 * Template for Questions.gs (the real one is git-ignored because it contains the answers).
 * Format: [topic, question, a, b, c, d, answer (a/b/c/d), explanation, discussion prompt,
 *          intro in plain words (shown before answering, must not give the answer away),
 *          further-reading links separated by spaces (shown after answering)]
 */
const QUESTIONS = [
  ["Git", "What does `git stash` do?",
    "Temporarily shelves uncommitted changes", "Deletes history", "Merges two branches", "Tags a release",
    "a", "`git stash pop` brings the changes back.", "Favourite git command nobody else knows?",
    "Sometimes you're mid-change and need to switch branches, but you're not ready to commit yet.",
    "https://git-scm.com/docs/git-stash"]
];
