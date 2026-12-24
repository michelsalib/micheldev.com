import { beforeAll, describe, expect, test } from "bun:test";
import { ART, portraitArt } from "../src/ascii.ts";
import { build } from "../src/build.ts";
import {
  liveServices,
  loadContent,
  metricValue,
  t,
  tl,
  totalStars,
} from "../src/content.ts";
import { escapeHtml, html, htmlLines, raw } from "../src/html.ts";

let home = "";
let cvEn = "";
let cvFr = "";

beforeAll(async () => {
  await build();
  home = await Bun.file("dist/index.html").text();
  cvEn = await Bun.file("dist/cv/index.html").text();
  cvFr = await Bun.file("dist/cv/fr/index.html").text();
});

describe("html helpers", () => {
  test("interpolation escapes by default", () => {
    const evil = '<script>alert("x")</script>';
    expect(String(html`<p>${evil}</p>`)).toBe(
      "<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</p>",
    );
  });

  test("raw() opts out, explicitly", () => {
    expect(String(html`<p>${raw("<b>ok</b>")}</p>`)).toBe("<p><b>ok</b></p>");
  });

  test("escapes the quote characters that break attributes", () => {
    expect(escapeHtml(`" '`)).toBe("&quot; &#39;");
  });

  test("htmlLines() keeps authored breaks and passes markup through", () => {
    // Unescaped by contract — it only ever receives *_html fields, which is what
    // lets a marginal note carry a link.
    expect(String(htmlLines('a\n<a href="/cv">b</a>'))).toBe(
      'a<br><a href="/cv">b</a>',
    );
    expect(String(htmlLines("trailing\n"))).toBe("trailing");
  });

  test("nullish and false render as nothing, not as text", () => {
    expect(String(html`${null}${undefined}${false}`)).toBe("");
  });
});

describe("built output", () => {
  test("emits every page", async () => {
    for (const path of [
      "dist/index.html",
      "dist/cv/index.html",
      "dist/cv/fr/index.html",
      "dist/404.html",
      "dist/sitemap.xml",
      "dist/robots.txt",
      "dist/assets/favicon.svg",
      "dist/.hosts.json",
      "dist/assets/fonts/ubuntu-sans.woff2",
      "dist/assets/fonts/ubuntu-sans-mono.woff2",
    ]) {
      expect(await Bun.file(path).exists()).toBe(true);
    }
  });

  test("asset hrefs are content-hashed, so they can be immutable", () => {
    expect(home).toMatch(/\/assets\/home\.[0-9a-z]{8}\.css/);
    expect(home).toMatch(/\/assets\/theme\.[0-9a-z]{8}\.js/);
    expect(cvEn).toMatch(/\/assets\/cv\.[0-9a-z]{8}\.js/);
  });

  test("the referenced stylesheet actually exists", async () => {
    const href = home.match(/\/assets\/home\.[0-9a-z]{8}\.css/)?.[0];
    expect(href).toBeTruthy();
    expect(await Bun.file(`dist${href}`).exists()).toBe(true);
  });

  test("theme restore is inline, before any stylesheet", () => {
    // If it were deferred, a saved theme would flash the other one first.
    const script = home.indexOf('localStorage.getItem("theme")');
    const css = home.indexOf("stylesheet");
    expect(script).toBeGreaterThan(-1);
    expect(script).toBeLessThan(css);
  });

  test("CSS keeps all three theme states", async () => {
    const href = home.match(/\/assets\/home\.[0-9a-z]{8}\.css/)?.[0];
    const css = await Bun.file(`dist${href}`).text();
    expect(css).toContain("prefers-color-scheme:dark");
    expect(css).toContain("[data-theme=light]");
    expect(css).toContain("[data-theme=dark]");
    // Body must paint its own background or it borrows the host's.
    expect(css).toMatch(/body\{[^}]*background:var\(--paper\)/);
  });

  test("fonts are preloaded and self-hosted", () => {
    expect(home).toContain('rel="preload"');
    expect(home).toContain("/assets/fonts/ubuntu-sans.woff2");
    // No third-party origin anywhere.
    expect(home).not.toMatch(/https?:\/\/(fonts|cdn|unpkg|jsdelivr)/);
  });

  test("canonical and hreflang are set on both CV locales", () => {
    expect(cvEn).toContain(
      '<link rel="canonical" href="https://micheldev.com/cv"',
    );
    expect(cvFr).toContain(
      '<link rel="canonical" href="https://micheldev.com/cv/fr"',
    );
    expect(cvEn).toContain('hreflang="fr"');
    expect(cvFr).toContain('hreflang="en"');
  });

  test("the sitemap is in the namespace a crawler recognises", async () => {
    // The wrong one is not a validation nit: Search Console rejects the whole
    // document, so none of the three URLs in it is read.
    const xml = await Bun.file("dist/sitemap.xml").text();
    expect(xml).toContain(
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    );
    expect(xml).not.toContain("w3.org");
    for (const path of ["/", "/cv", "/cv/fr"]) {
      expect(xml).toContain(`<loc>https://micheldev.com${path}</loc>`);
    }
  });

  test("every page carries a sized, absolute link-preview card", () => {
    // Relative og:image URLs are ignored by most unfurlers, and a card with no
    // declared size renders as a thumbnail on some of them.
    for (const page of [home, cvEn, cvFr]) {
      expect(page).toContain(
        '<meta property="og:image" content="https://micheldev.com/assets/img/og.png" />',
      );
      expect(page).toContain('<meta property="og:image:width" content="1200"');
      expect(page).toContain('<meta property="og:image:height" content="630"');
      expect(page).toContain(
        '<meta name="twitter:card" content="summary_large_image" />',
      );
    }
  });

  test("the CV pair names a default for readers of neither language", () => {
    for (const page of [cvEn, cvFr]) {
      expect(page).toContain('hreflang="x-default"');
      // Pointing at the English page, not at whichever one this is.
      expect(page).toMatch(
        /hreflang="x-default"\s*\n?\s*href="https:\/\/micheldev\.com\/cv"/,
      );
    }
    // The homepage has no alternate, so it must not claim a default.
    expect(home).not.toContain("x-default");
  });

  test("404 is noindex", async () => {
    const page = await Bun.file("dist/404.html").text();
    expect(page).toContain('name="robots" content="noindex"');
  });
});

describe("content is rendered, not invented", () => {
  test("every employer appears on the CV, in order", async () => {
    const { cv } = await loadContent();
    let cursor = -1;
    for (const job of cv.experience) {
      const at = cvEn.indexOf(job.employer, cursor);
      expect(at).toBeGreaterThan(cursor);
      cursor = at;
    }
  });

  // The homepage hero counts open source; the CV masthead counts the career.
  // Same component, two sources — assert each page renders its own set, or a
  // swapped argument would silently put career figures back on the homepage.
  test("each page's hero tiles come from its own metrics", async () => {
    const content = await loadContent();
    const { cv, projects } = content;

    for (const metric of projects.metrics) {
      expect(home).toContain(`<span class="l">${t(metric.label, "en")}</span>`);
      // `[^>]*` because a tile the client can refresh also carries data-stat.
      // Matched rather than compared whole so this keeps testing what it was
      // written to test — that the figure is rendered — and not the attribute
      // list, which tests/stats.test.ts asserts on its own.
      const figure = metricValue(metric, content).replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&",
      );
      expect(home).toMatch(new RegExp(`<span class="n"[^>]*>${figure}</span`));
    }
    // The career figures appear on the homepage now — in the proof band, which
    // is a rule of numbers linking to /cv, and nowhere else. The assertion used
    // to be that they were absent from the page entirely; what it was protecting
    // is that they never become hero tiles, so that is what it says now. The
    // timeline itself is guarded by the next test, which is the stronger claim.
    for (const metric of cv.metrics ?? []) {
      expect(cvEn).toContain(`<span class="l">${t(metric.label, "en")}</span>`);
      expect(home).toContain(
        `<span class="fig-l">${t(metric.label, "en")}</span>`,
      );
      expect(home).not.toContain(
        `<span class="l">${t(metric.label, "en")}</span>`,
      );
    }
    // And the band hands off, rather than restating.
    expect(home).toContain('<a class="proof-link" href="/cv"');
  });

  test("the hero hands off to the CV, and the link is styled as one", async () => {
    // The thesis is a *_html field so it can carry this anchor. Base CSS strips
    // colour and underline from every `a`, so the markup alone would render a
    // link that looks exactly like the prose around it — assert both halves.
    expect(home).toContain('<a href="/cv">CV</a>');

    const href = home.match(/\/assets\/home\.[0-9a-z]{8}\.css/)?.[0];
    const css = await Bun.file(`dist${href}`).text();
    expect(css).toMatch(/\.thesis a\{[^}]*color:var\(--ink\)/);
    expect(css).toMatch(/\.thesis a\{[^}]*border-bottom:/);
  });

  // The career belongs to /cv. The homepage names the current employer in one
  // sentence of hero copy and links out — no timeline, no cards, no job titles.
  // Employer names alone are not the test: the OSS archive is legitimately
  // filed under the company I ran at the time.
  test("the homepage does not restate the career", async () => {
    const { cv } = await loadContent();
    const body = home.slice(home.indexOf("<body>"));
    expect(body).not.toContain('id="work"');
    expect(body).not.toContain('class="tl"');
    expect(body).not.toContain('class="panels"');

    for (const job of cv.experience) {
      for (const role of job.roles)
        expect(body).not.toContain(t(role.title, "en"));
    }
  });

  // The braces are the fix for four numbers that were typed out: the page read
  // "50 repos · 510 stars" beside a tile that fetched 51 and 541.
  describe("figures quoted in prose", () => {
    test("no placeholder survives into a built page", () => {
      for (const page of [home, cvEn, cvFr]) {
        expect(page).not.toMatch(
          /\{(years|stars|repos|live_services|oss_years|downloads|employers|projects)\}/,
        );
      }
    });

    test("a quoted live figure carries the same handle as a tile", async () => {
      const { projects } = await loadContent();
      // The GitHub card's note quotes {repos}; the tile derives the same key.
      expect(home).toContain(
        `<span data-stat="repos">${projects.archive.total_repos}</span>`,
      );
      // And the fold summary quotes both, so it agrees with the tiles above it.
      expect(home).toMatch(
        /<span data-stat="repos">\d+<\/span>\s*repos · <span data-stat="stars">\d+<\/span> stars/,
      );
    });

    test("a figure counted from content/ is rendered plainly", async () => {
      const { projects } = await loadContent();
      // live_services is derived from projects.yaml, so it is already current:
      // a data-stat span would promise a refresh that changes nothing.
      expect(home).toContain(
        `${liveServices(projects)} services under this domain`,
      );
    });

    test("the meta description resolves its figure at build time", async () => {
      const content = await loadContent();
      expect(home).toContain(
        `Open source, ${totalStars(content.projects)} GitHub stars.`,
      );
    });
  });

  test("star total is summed from the data, never hardcoded", async () => {
    const { projects } = await loadContent();
    expect(home).toContain(String(totalStars(projects)));
  });

  // The whole point of the lead plate. Six deployments used to render as a
  // comma-joined list of bare labels under the blurb — unclickable, and not
  // even whole hostnames. Assert each one is a link to its own service, with
  // the apex taken from site.yaml rather than written out six times.
  test("every live service is listed and linked at its own host", async () => {
    const { site, projects } = await loadContent();
    const [lead] = projects.active;
    for (const service of lead?.subdomains ?? []) {
      const url = `https://${service.host}.${site.hosts.canonical}`;
      expect(home).toContain(`<a class="svc" href="${url}">`);
      expect(home).toContain(`<span class="what">${service.what}</span>`);
    }
    expect(liveServices(projects)).toBeGreaterThan(0);
    expect(home).toContain(`<span class="live-n">${liveServices(projects)}`);
  });

  // The reason the section was reorganised: the archive is seven repositories
  // last touched in 2016, and it used to take more of the page than everything
  // still running. It stays on the page, inside a fold that starts closed.
  test("the archive is folded, and the running work is above it", async () => {
    const body = home.slice(home.indexOf("<body>"));
    expect(body).toContain('<details class="fold reveal">');
    expect(body).not.toContain("<details open");
    expect(body.indexOf('class="lead reveal"')).toBeLessThan(
      body.indexOf('<details class="fold'),
    );
    expect(body.indexOf('class="cards reveal"')).toBeLessThan(
      body.indexOf('<details class="fold'),
    );
    // The table itself is unchanged — assert it did not escape the fold.
    const fold = body.slice(body.indexOf('<details class="fold'));
    expect(fold).toContain('<table class="archive">');
  });

  test("each employer gets its own timeline hue", async () => {
    const { cv } = await loadContent();
    // Hues arrive as classes, not inline styles — CSP blocks style attributes.
    const seen = new Set<string>();
    for (let i = 1; i <= cv.experience.length; i++) {
      expect(cvEn).toContain(`class="job hue-${i}`);
      seen.add(`hue-${i}`);
    }
    expect(seen.size).toBe(cv.experience.length);
  });

  // This test used to assert the *mechanism* — "is the contact line wrapped in
  // .print-contact?" — and passed while the requirement was broken, because the
  // mechanism was `display: none`, which hides text from readers and from nobody
  // else. Both values shipped in the public /cv source for as long as the site
  // was up. The requirement is that the strings are ABSENT. Assert that.
  test.each([
    ["dist/index.html", "home"],
    ["dist/cv/index.html", "cv"],
    ["dist/cv/fr/index.html", "cv/fr"],
    ["dist/404.html", "404"],
  ])("%s contains neither email nor phone", async (path) => {
    const { cv } = await loadContent();
    const page = await Bun.file(path).text();

    if (cv.person.email) expect(page).not.toContain(cv.person.email);
    if (cv.person.phone) {
      expect(page).not.toContain(cv.person.phone);
      // Formatting-independent: any +33 number at all is a failure.
      expect(page).not.toMatch(/\+\s?33[\d\s.-]{6,}/);
    }
    expect(page).not.toContain("print-contact");
  });

  test("nothing served from dist/ leaks the phone, in any file type", async () => {
    // Belt and braces across the whole deployable tree, not just the HTML — the
    // sitemap, the JSON, the JS bundles and the PDFs all ship from here.
    const { cv } = await loadContent();
    if (!cv.person.phone) return;

    const glob = new Bun.Glob("**/*");
    const offenders: string[] = [];
    for await (const entry of glob.scan({ cwd: "dist", dot: true })) {
      if (entry.endsWith(".pdf") || entry.endsWith(".woff2")) continue;
      const text = await Bun.file(`dist/${entry}`).text();
      if (text.includes(cv.person.phone)) offenders.push(entry);
    }
    expect(offenders).toEqual([]);
  });

  test("no file in the repository carries the phone number", async () => {
    // The repository is public, and this is the test that keeps that safe.
    //
    // Phone only, deliberately. The email is in every commit's author metadata —
    // `git log --format=%ae` returns it — which GitHub exposes through the UI and
    // the API on any public repo, and it is also package.json's author field. A
    // test forbidding the email would fail on facts nothing in this build
    // controls, or worse, pass while implying a protection that does not exist.
    // The phone appears in no commit and no file, so it is genuinely containable,
    // and it is the field worth containing.
    // Deliberately does NOT require CV_PHONE. An earlier version threw without
    // it, which failed CI on the one step that has no reason to hold the secret
    // and, worse, would have skipped the check on fork PRs — the exact case where
    // an untrusted contributor might add a number. The pattern scan is the real
    // guard and needs no secret; the literal and digit checks are a bonus when
    // the value happens to be in the environment.
    const { cv } = await loadContent();
    const phone = cv.person.phone;
    const digits = phone?.replace(/\D/g, "");
    const glob = new Bun.Glob("**/*.{ts,yaml,json,md,css,html,sh,tf,yml}");
    const offenders: string[] = [];

    for await (const entry of glob.scan({ cwd: ".", dot: false })) {
      if (/^(node_modules|dist|\.print|\.git)\//.test(entry)) continue;
      const text = await Bun.file(entry).text();

      // Any French mobile, however it is spaced or punctuated.
      if (/\+\s?33[\s.-]?6[\d\s.-]{8,}/.test(text)) {
        offenders.push(`${entry} (+33 pattern)`);
      }
      if (phone && text.includes(phone)) offenders.push(`${entry} (literal)`);
      if (digits && text.replace(/\D/g, "").includes(digits)) {
        offenders.push(`${entry} (digits)`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test("the PDF source copies do carry the contact line", async () => {
    // The other half of the requirement: the details must still reach the PDF.
    // These live outside dist/, so they are never served or containerised.
    //
    // CV_EMAIL and CV_PHONE are optional by design — a clone with no .env and
    // no secrets still builds, and then there is no line to carry. Asserting
    // one exists unconditionally fails on exactly that supported case, so the
    // empty environment gets the opposite assertion: no empty <p> either.
    const { cv } = await loadContent();
    const details = [cv.person.email, cv.person.phone].filter(
      (detail): detail is string => Boolean(detail),
    );
    for (const path of [".print/cv/index.html", ".print/cv/fr/index.html"]) {
      expect(await Bun.file(path).exists()).toBe(true);
      const page = await Bun.file(path).text();
      if (details.length === 0) {
        expect(page).not.toContain("print-contact");
        continue;
      }
      expect(page).toContain("print-contact");
      for (const detail of details) expect(page).toContain(detail);
    }
  });

  // The one field on the CV that is screen-only for a layout reason rather than
  // a privacy one: the paragraphs are as long as the bullets they explain, and
  // printing them pushes the PDF past the three pages pdf.ts allows.
  test("the long version renders on the page, folded and closed", async () => {
    const { cv } = await loadContent();
    const withStory = cv.experience
      .flatMap((job) => job.roles.flatMap((role) => role.projects))
      .filter((project) => project.story);
    expect(withStory.length).toBeGreaterThan(0);

    expect(cvEn).toContain('<details class="story">');
    expect(cvEn).not.toContain('<details class="story" open');
    for (const project of withStory) {
      for (const paragraph of tl(project.story, "en")) {
        expect(cvEn).toContain(paragraph.slice(0, 40));
      }
    }
  });

  test("the print stylesheet drops the long version", async () => {
    // `details` prints its summary even when closed, so the whole element goes.
    const href = cvEn.match(/\/assets\/cv\.[0-9a-z]{8}\.css/)?.[0];
    const css = await Bun.file(`dist${href}`).text();
    const print = css.slice(css.indexOf("@media print"));
    expect(print).toContain(".story{display:none}");
  });

  test("French page renders French prose", async () => {
    const { cv } = await loadContent();
    const summary = typeof cv.summary === "string" ? cv.summary : cv.summary.fr;
    expect(cvFr).toContain(summary.slice(0, 40).trim());
    expect(cvFr).toContain('lang="fr"');
  });
});

/**
 * The homepage and the CV open on the same plate, and the homepage's picture is
 * generated from the CV's photograph at build time rather than committed beside
 * it. Both halves of that are worth a test: the composition, because it now
 * lives in one stylesheet that either page can break, and the derivation,
 * because a committed .txt is exactly what this was built to avoid.
 */
describe("the masthead both pages open on", () => {
  let homeCss = "";
  let cvCss = "";

  beforeAll(async () => {
    const home = await Bun.file("dist/index.html").text();
    const cv = await Bun.file("dist/cv/index.html").text();
    homeCss = await Bun.file(
      `dist${home.match(/\/assets\/home\.[0-9a-z]{8}\.css/)?.[0]}`,
    ).text();
    cvCss = await Bun.file(
      `dist${cv.match(/\/assets\/cv\.[0-9a-z]{8}\.css/)?.[0]}`,
    ).text();
  });

  test("both pages render the plate, the figures and the scroll cue", () => {
    for (const page of [home, cvEn, cvFr]) {
      expect(page).toContain('<section class="band">');
      expect(page).toContain('<div class="plate">');
      expect(page).toContain('<div class="figures">');
      expect(page).toContain('<p class="notch"><span>scroll</span></p>');
    }
  });

  test("the geometry is shared, and only the picture is per-page", () => {
    // The plate is in 02-base.css, so it reaches both sheets. If it were ever
    // copied back into a page sheet this still passes — which is why the second
    // half matters: the two pictures must NOT reach each other's sheet.
    for (const css of [homeCss, cvCss]) expect(css).toContain(".plate{");
    expect(homeCss).toMatch(/\.art\{/);
    expect(homeCss).not.toMatch(/\.portrait\{/);
    expect(cvCss).toMatch(/\.portrait\{/);
    expect(cvCss).not.toMatch(/\.art\{/);
  });

  test("the homepage's picture is the art the generator produced", async () => {
    const art = await portraitArt();
    // Character for character, which holds because the ramp contains nothing
    // `html` would escape — tests/ascii.test.ts asserts that separately.
    expect(home).toContain(art.wide);
    expect(home).toContain(art.narrow);
    for (const [kind, at] of [
      ["wide", ART.wide],
      ["narrow", ART.narrow],
    ] as const) {
      expect(home).toContain(`class="art ${kind}"`);
      // The grid width, for src/client/art.ts: the rendered lines have their
      // trailing spaces stripped, so it cannot be read off the longest one.
      expect(home).toContain(`data-cols="${at.cols}">`);
    }
    expect(home).toContain('role="img"');
  });

  test("only the homepage ships the script that turns the flaps", () => {
    // /cv has a photograph in that corner and nothing to flip, so the bundle has
    // no business on it.
    expect(home).toMatch(/<script src="\/assets\/art\.[0-9a-z]{8}\.js" defer>/);
    expect(cvEn).not.toMatch(/\/assets\/art\.[0-9a-z]{8}\.js/);
    expect(cvFr).not.toMatch(/\/assets\/art\.[0-9a-z]{8}\.js/);
  });

  test("the homepage masthead costs no image request", () => {
    // The point of rendering it as characters. The CV still serves the
    // photograph, and still preloads it — it is the largest paint on that page.
    const body = home.slice(home.indexOf("<body>"));
    expect(body).not.toContain("<img");
    expect(home).not.toContain('as="image"');
    expect(cvEn).toContain("<img");
    expect(cvEn).toContain('as="image"');
  });

  test("the blocks the picture is drawn in bring their own face", () => {
    // ░▒▓█ are outside every Latin subset, so the picture ships 1.6 KB of DejaVu
    // Sans Mono with it. `font-display: block` means a fallback never paints —
    // it would shear the grid rather than degrade — so the homepage has to
    // preload it, and /cv, which has a photograph in that corner, must not.
    expect(homeCss).toContain("DVMono");
    expect(homeCss).toMatch(/\.art\{[^}]*font-family:var\(--f-blocks\)/);
    // 00-fonts.css is concatenated verbatim rather than minified — its url()s
    // only resolve once dist/ exists — so it keeps its whitespace.
    expect(homeCss).toMatch(/font-display:\s*block/);

    const flat = (page: string) => page.replace(/\s+/g, " ");
    expect(flat(home)).toContain(
      '<link rel="preload" href="/assets/fonts/dejavu-sans-mono-blocks.woff2" as="font"',
    );
    expect(cvEn).not.toContain("dejavu-sans-mono-blocks");
    expect(cvFr).not.toContain("dejavu-sans-mono-blocks");
  });

  test("that face is served from this origin, like every other byte", async () => {
    expect(
      await Bun.file(
        "dist/assets/fonts/dejavu-sans-mono-blocks.woff2",
      ).exists(),
    ).toBe(true);
    // Small enough that blocking on it is a frame, not a wait.
    const size = Bun.file(
      "dist/assets/fonts/dejavu-sans-mono-blocks.woff2",
    ).size;
    expect(size).toBeLessThan(4096);
  });

  test("the art sizes and swaps off its own box, not the viewport", () => {
    // Every number in the art's geometry is a share of `100cqw`, so the box has
    // to be a query container: without container-type, `cqw` falls back to the
    // viewport and the art is sized off the window instead of off its column.
    expect(homeCss).toMatch(
      /\.ascii-portrait\{[^}]*container-type:inline-size/,
    );
    // And which of the two renderings shows is a question about the box too —
    // 420px of it on a tablet wants the detailed one however narrow the window.
    // (The minifier rewrites `max-width: 380px` to the range form.)
    expect(homeCss).toMatch(/@container \(width<=380px\)/);
  });

  test("the visit line reserves its row before it has anything in it", () => {
    // The figure block is anchored to the plate's floor, so a row appearing
    // under the tiles does not push anything down — it pushes the tiles up.
    // Measured at 28px of masthead hop, a second after the page had settled.
    // So `hidden` has to keep its box on this one element, and the box has to
    // have the line's height in it while it is empty.
    expect(homeCss).toMatch(/\.pulse\[hidden\]\{[^}]*display:block/);
    expect(homeCss).toMatch(/\.pulse\[hidden\]\{[^}]*visibility:hidden/);
    expect(homeCss).toMatch(/\.pulse\{[^}]*min-height:1lh/);
    // Still hidden in the markup: a reader with no JS, or a zone with no
    // Cloudflare token, must not be shown an empty line.
    expect(home).toContain('<p class="pulse" data-visits hidden></p>');
  });

  test("a screen reader is told it is a picture of him", () => {
    // Not thirty-five rows of punctuation.
    const labels = home.match(/aria-label="Michel Salib"/g) ?? [];
    expect(labels).toHaveLength(2);
    expect(home).toContain('role="img"');
  });
});

describe("print stylesheet cascade", () => {
  // Two real bugs came from source order here, both silent: the responsive
  // block overrode the print aside order (A4 at 12mm is ~703 CSS px, so
  // max-width:880px matches while printing), and the base .print-contact rule
  // ended up after the print override that reveals it. Same specificity in both
  // cases, so position decided it — and the only symptom was a wrong PDF.
  let css = "";

  beforeAll(async () => {
    // The print block lives in the CV sheet, which only /cv links.
    const page = await Bun.file("dist/cv/index.html").text();
    const href = page.match(/\/assets\/cv\.[0-9a-z]{8}\.css/)?.[0];
    expect(href).toBeTruthy();
    css = await Bun.file(`dist${href}`).text();
  });

  test("@media print comes after the responsive breakpoints", () => {
    const print = css.indexOf("@media print");
    // the minifier writes the breakpoint either way
    const responsive = Math.max(
      css.lastIndexOf("max-width:880px"),
      css.lastIndexOf("width<=880px"),
    );
    expect(print).toBeGreaterThan(-1);
    expect(responsive).toBeGreaterThan(-1);
    expect(print).toBeGreaterThan(responsive);
  });

  test("print reveals the contact block after the base rule hides it", () => {
    const hidden = css.indexOf(".print-contact{display:none}");
    const print = css.indexOf("@media print");
    expect(hidden).toBeGreaterThan(-1);
    expect(hidden).toBeLessThan(print);
  });

  test("print disables the scroll-driven animations", () => {
    // Without this they freeze on their `from` keyframe — opacity 0 — and the
    // CV prints blank.
    const print = css.slice(css.indexOf("@media print"));
    expect(print).toContain("animation:none");
  });

  test("print avoids breaking after a heading", () => {
    const print = css.slice(css.indexOf("@media print"));
    expect(print).toContain("break-after:avoid");
  });
});

describe("CSP compatibility", () => {
  // `style-src 'self'` with no 'unsafe-inline' blocks inline style attributes
  // outright: the attribute stays in the DOM and contributes zero declarations.
  // Every hue used to arrive that way, so the CV rendered a grey spine with no
  // node rings and nothing pointed at the cause. Hues are classes now.
  test.each([
    ["dist/index.html", "home"],
    ["dist/cv/index.html", "cv"],
    ["dist/cv/fr/index.html", "cv/fr"],
    ["dist/404.html", "404"],
  ])("%s carries no inline style attributes", async (path) => {
    const page = await Bun.file(path).text();
    expect(page).not.toMatch(/\sstyle="/);
  });

  test("hue classes are defined for every employer", async () => {
    const { cv } = await loadContent();
    const page = await Bun.file("dist/cv/index.html").text();
    const href = page.match(/\/assets\/cv\.[0-9a-z]{8}\.css/)?.[0];
    const css = await Bun.file(`dist${href}`).text();

    for (let i = 1; i <= cv.experience.length; i++) {
      expect(page).toContain(`hue-${i}`);
      expect(css).toContain(`.hue-${i}{--hue:var(--w${i})}`);
    }
  });
});

describe("client scripts keep to themselves", () => {
  // Loaded as classic `<script defer>`, so a bundle's top-level `var` is a
  // global. When they were ESM, art.js's minified `var c` overwrote stats.js's
  // tile list before /stats.json answered, and no live figure ever reached the
  // page — silently, because that fetch swallows every error on purpose.
  test("every script a page loads is wrapped in its own scope", async () => {
    const srcs = new Set(
      [home, cvEn].flatMap((page) =>
        [...page.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]),
      ),
    );
    expect(srcs.size).toBeGreaterThan(1);

    for (const src of srcs) {
      const code = (await Bun.file(`dist${src}`).text()).trim();
      expect(code).toStartWith("(()=>{");
      expect(code).toEndWith("})();");
    }
  });
});

describe("top bar has no blanket selectors", () => {
  // `.bar nav a` at (0,2,1) captured every anchor in the nav and silently
  // outranked the components placed there: the PDF button lost its padding and
  // colour (a 35x29 circle with --ink-2 text on a near-white pill) and the
  // language switcher collapsed EN/FR together. Plain links carry .nav-link now.
  test.each([
    ["dist/index.html", /\/assets\/home\.[0-9a-z]{8}\.css/],
    ["dist/cv/index.html", /\/assets\/cv\.[0-9a-z]{8}\.css/],
  ])("%s: nav styling is scoped to .nav-link", async (page, pattern) => {
    const html = await Bun.file(page).text();
    const href = html.match(pattern)?.[0];
    const css = await Bun.file(`dist${href}`).text();

    // A bare `.bar nav a` rule, with no further qualifier, is the bug.
    expect(css).not.toMatch(/\.bar nav a\s*[{,]/);
    expect(css).not.toMatch(/\.bar nav a:hover/);
  });

  test("every plain nav link is marked, and components are not", async () => {
    const html = await Bun.file("dist/index.html").text();
    const anchors =
      html
        .slice(html.indexOf("<nav>"), html.indexOf("</nav>"))
        .match(/<a [^>]*>/g) ?? [];
    expect(anchors.length).toBeGreaterThan(0);
    for (const anchor of anchors) expect(anchor).toContain("nav-link");
  });
});

/**
 * The runtime image is assembled from two lists that are edited separately: the
 * Dockerfile's COPY, and .dockerignore — which denies everything and allows back
 * by name. A file named in one and not the other is absent from the build
 * context, and `docker build` fails on it.
 *
 * That is exactly how src/stats.ts shipped broken. Every check in this repo went
 * green, because none of them builds the image, and the deploy failed at
 * `COPY ... src/stats.ts: not found` after the merge. These assertions are the
 * cheap half of that lesson; running `docker build` is the other half.
 */
describe("the runtime image carries what the server needs", () => {
  /** Local modules src/server.ts pulls in at runtime, transitively. */
  async function runtimeModules(entry: string): Promise<Set<string>> {
    const seen = new Set<string>();

    async function walk(file: string) {
      if (seen.has(file)) return;
      seen.add(file);
      const source = await Bun.file(file).text();
      // `import type` is erased and never loaded, so it needs nothing in the
      // image. Anything else that names a relative path does.
      for (const match of source.matchAll(
        /import\s+(?!type\s)[^;]*?from\s+"(\.[^"]+)"/g,
      )) {
        const target = new URL(match[1] as string, `file:///${file}`).pathname;
        await walk(target.replace(/^\//, ""));
      }
    }

    await walk(entry);
    return seen;
  }

  test("every module it imports is both copied and un-ignored", async () => {
    const modules = await runtimeModules("src/server.ts");
    // If this ever drops to one, the walk broke rather than the image shrinking.
    expect(modules.size).toBeGreaterThan(1);

    const dockerfile = await Bun.file("Dockerfile").text();
    const ignore = await Bun.file(".dockerignore").text();

    const copied = new Set(
      dockerfile
        .split("\n")
        .filter((line) => line.startsWith("COPY "))
        .flatMap((line) => line.slice(5).trim().split(/\s+/).slice(0, -1)),
    );
    const allowed = new Set(
      ignore
        .split("\n")
        .filter((line) => line.startsWith("!"))
        .map((line) => line.slice(1).trim()),
    );

    for (const module of modules) {
      expect(copied).toContain(module);
      expect(allowed).toContain(module);
    }
  });

  test("none of them imports a package, because there is no node_modules", async () => {
    for (const module of await runtimeModules("src/server.ts")) {
      const source = await Bun.file(module).text();
      const specifiers = [...source.matchAll(/\sfrom\s+"([^"]+)"/g)].map(
        (match) => match[1] as string,
      );
      for (const specifier of specifiers) {
        // A bare specifier resolves through node_modules, which the image does
        // not have — the container would start and then throw on first request.
        expect(specifier.startsWith(".")).toBe(true);
      }
    }
  });
});
