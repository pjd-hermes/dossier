import { afterEach, describe, expect, it, vi } from "vitest";

import { json, stubFetch } from "@/lib/ai/test-http";

import { builtInAdapter } from "@/lib/portals/adapters";

import { EMPTY_QUERY } from "./search";

const usajobs = builtInAdapter("USAJOBS");

vi.mock("@/lib/posting-fetch", () => ({ fetchPosting: vi.fn() }));

const query = { ...EMPTY_QUERY, keywords: "data analyst", place: "Washington, DC", country: "us", postedWithin: "week" as const };
const credentials = { email: "me@example.com", key: "usa-key" };

const page = {
  SearchResult: {
    SearchResultCount: 2,
    SearchResultCountAll: 60,
    SearchResultItems: [
      {
        MatchedObjectId: "812345600",
        MatchedObjectDescriptor: {
          PositionTitle: "Data Analyst",
          PositionURI: "https://www.usajobs.gov/job/812345600",
          ApplyURI: ["https://www.usajobs.gov/job/812345600?apply=1"],
          PositionLocationDisplay: "Washington, District of Columbia",
          OrganizationName: "Bureau of Labor Statistics",
          DepartmentName: "Department of Labor",
          QualificationSummary: "You need one year of specialized experience.",
          PositionRemuneration: [{ MinimumRange: "99172", MaximumRange: "128334", RateIntervalCode: "PA", Description: "Per Year" }],
          PublicationStartDate: "2026-12-10",
          UserArea: { Details: { JobSummary: "Analyze labor <b>statistics</b>." } },
        },
      },
      { MatchedObjectId: "812345601", MatchedObjectDescriptor: { PositionTitle: "Statistician", PositionURI: "javascript:alert(1)", DepartmentName: "Department of Commerce" } },
    ],
  },
};

afterEach(() => vi.unstubAllGlobals());

describe("USAJOBS search", () => {
  it("sends the registered email as the User-Agent and the key as Authorization-Key", async () => {
    const requests = stubFetch(() => json(page));
    await usajobs.search(query, credentials, null);
    const [{ url, headers }] = requests;
    expect(`${url.origin}${url.pathname}`).toBe("https://data.usajobs.gov/api/search");
    expect(Object.fromEntries(url.searchParams)).toEqual({ Keyword: "data analyst", LocationName: "Washington, DC", DatePosted: "7", ResultsPerPage: "25", Page: "1" });
    expect(headers.get("user-agent")).toBe("me@example.com");
    expect(headers.get("authorization-key")).toBe("usa-key");
  });

  it("asks for remote jobs when remote only, and leaves out what isn't asked", async () => {
    const requests = stubFetch(() => json(page));
    await usajobs.search({ ...query, place: "", remoteOnly: true, postedWithin: "any" }, credentials, "page:2");
    const [{ url }] = requests;
    expect(url.searchParams.get("RemoteIndicator")).toBe("True");
    expect(url.searchParams.get("Page")).toBe("2");
    expect(url.searchParams.has("LocationName")).toBe(false);
    expect(url.searchParams.has("DatePosted")).toBe(false);
  });

  it("maps results to the shared shape and drops a link that isn't http(s)", async () => {
    stubFetch(() => json(page));
    const result = await usajobs.search(query, credentials, null);
    expect(result.next).toBe("page:2");
    expect(result.postings[0]).toMatchObject({
      source: "USAJOBS",
      externalId: "812345600",
      title: "Data Analyst",
      company: "Bureau of Labor Statistics",
      place: "Washington, District of Columbia",
      salary: "USD 99,172–128,334 a year",
      postedAt: "2026-12-10T00:00:00.000Z",
      url: "https://www.usajobs.gov/job/812345600",
      complete: false,
    });
    expect(result.postings[0].description).toBe("Analyze labor statistics.\n\nYou need one year of specialized experience.");
    expect(result.postings[1]).toMatchObject({ company: "Department of Commerce", url: "" });
  });

  it("stops at the last page", async () => {
    stubFetch(() => json({ SearchResult: { ...page.SearchResult, SearchResultCountAll: 40 } }));
    expect((await usajobs.search(query, credentials, "page:2")).next).toBeNull();
  });

  it("says the key is wrong on a 401", async () => {
    stubFetch(() => new Response("no", { status: 401 }));
    await expect(usajobs.search(query, credentials, null)).rejects.toMatchObject({ problem: "key" });
  });
});
