import { describe, expect, it } from "vitest";
import type { FeatureInput } from "./match.ts";
import { captionFor, planShots, routeSlug, scorePage, tokens, uniqueSlug } from "./match.ts";

const features: FeatureInput[] = [
  { id: "authentication", title: "Authentication", words: ["login", "register"] },
  { id: "tags", title: "Tags", words: ["tag"] },
  { id: "expanding-cards", title: "Expanding Cards", words: ["click", "cards"] },
  { id: "progress-steps", title: "Progress Steps", words: ["click", "steps"] },
];

describe("tokens", () => {
  it("lowercases, drops stop words and singularises", () => {
    expect(tokens("The Expanding Cards page")).toEqual(["expanding", "card"]);
    expect(tokens("class")).toEqual(["class"]);
  });
});

describe("scorePage", () => {
  it("weights route over title over headings", () => {
    const f = features[0] as FeatureInput;
    expect(scorePage(f, { route: "/auth/login", title: "", headings: [] }).score).toBe(3);
    expect(scorePage(f, { route: "/", title: "Login", headings: [] }).score).toBe(2);
    expect(scorePage(f, { route: "/", title: "", headings: ["Login"] }).score).toBe(1);
  });
  it("counts what the page visibly contains, so a code-block page can show a syntax feature", () => {
    const f: FeatureInput = { id: "syn", title: "Syntax highlighting", words: ["code", "prism"] };
    const post = { route: "/blog/third/", title: "Third post", headings: ["Code"] };
    expect(scorePage(f, post).score).toBe(1);
    expect(scorePage(f, { ...post, signals: ["code", "syntax highlighting"] }).score).toBe(4);
  });
  it("scores zero for a feature with no words", () => {
    expect(
      scorePage({ id: "x", title: "", words: [] }, { route: "/a", title: "a", headings: [] }),
    ).toEqual({ score: 0, distinct: 0 });
  });
});

describe("planShots", () => {
  const pages = [
    { route: "/auth/login", title: "Sign In", headings: ["Sign In"] },
    { route: "/auth/register", title: "Register", headings: ["Register"] },
    { route: "/tags/second-tag/", title: "Tagged “second tag”", headings: [] },
    { route: "/about/", title: "About", headings: ["Who we are"] },
  ];

  it("sends each page to its best feature and skips pages that match nothing", () => {
    const plan = planShots(features, pages);
    expect(plan.map((p) => [p.featureId, p.route])).toEqual([
      ["authentication", "/auth/register"],
      ["tags", "/tags/second-tag/"],
    ]);
  });

  it("ranks the page matching two different words first and drops a one-word neighbour", () => {
    const plan = planShots(features, [
      ...pages,
      { route: "/auth/login-or-register", title: "Log in or register", headings: ["Login"] },
    ]);
    expect(plan.filter((p) => p.featureId === "authentication").map((p) => p.route)).toEqual([
      "/auth/login-or-register",
    ]);
  });

  it("honours perFeature", () => {
    const plan = planShots(
      features,
      [...pages, { route: "/auth/login-or-register", title: "Login", headings: [] }],
      { perFeature: 1 },
    );
    expect(plan.filter((p) => p.featureId === "authentication")).toHaveLength(1);
  });

  it("does not let one shared word pull a neighbour's page in", () => {
    const plan = planShots(features, [
      { route: "/expanding-cards/", title: "Expanding Cards", headings: ["Click a card"] },
      { route: "/progress-steps/", title: "Progress Steps", headings: ["Click next"] },
    ]);
    expect(plan.map((p) => [p.featureId, p.route])).toEqual([
      ["expanding-cards", "/expanding-cards/"],
      ["progress-steps", "/progress-steps/"],
    ]);
  });

  it("is deterministic", () => {
    expect(planShots(features, pages)).toEqual(planShots(features, [...pages]));
  });
});

describe("planShots coverage", () => {
  const blog: FeatureInput = { id: "posts", title: "Blog posts", words: ["blog", "post"] };
  const syntax: FeatureInput = { id: "syn", title: "Syntax highlighting", words: ["code"] };
  const post = (n: string, signals: string[] = []) => ({
    route: `/blog/${n}/`,
    title: `Post ${n}`,
    headings: [`Post ${n}`],
    signals,
  });

  it("lets a feature with no page take a spare one from a broader feature", () => {
    const pages = [post("a"), post("b", ["code", "syntax highlighting"])];
    const plan = planShots([blog, syntax], pages);
    expect(plan.map((p) => [p.featureId, p.route])).toEqual([
      ["posts", "/blog/a/"],
      ["syn", "/blog/b/"],
    ]);
  });
  it("never takes the donor's only or best page", () => {
    const plan = planShots([blog, syntax], [post("b", ["code", "syntax highlighting"])]);
    expect(plan.map((p) => p.featureId)).toEqual(["posts"]);
  });
});

describe("captionFor", () => {
  it("is plain text naming the feature, heading and route, within the limit", () => {
    const caption = captionFor(features[0] as FeatureInput, {
      route: "/auth/login",
      title: "t",
      headings: ["Sign In"],
    });
    expect(caption).toBe("Authentication, “Sign In”: the running app at /auth/login");
    const long = captionFor(features[0] as FeatureInput, {
      route: `/${"a".repeat(400)}`,
      title: "",
      headings: [],
    });
    expect(long.length).toBeLessThanOrEqual(200);
  });
});

describe("routeSlug", () => {
  it("makes stable file-safe names", () => {
    expect(routeSlug("/")).toBe("home");
    expect(routeSlug("/auth/login?next=1")).toBe("auth-login-next-1");
  });
});

describe("uniqueSlug", () => {
  it("never gives two routes of one feature the same file name", () => {
    const taken = new Set<string>();
    expect(uniqueSlug("/", taken)).toBe("home");
    expect(uniqueSlug("/home", taken)).toBe("home-2");
    expect(uniqueSlug("/home/", taken)).toBe("home-3");
    expect(uniqueSlug("/tags/", taken)).toBe("tags");
  });
});
