import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Ga4RunReportRequest,
  Ga4RunReportResponse,
} from "@/server/lib/ga4Client";
import { Ga4DataApiError, Ga4TokenError } from "@/server/lib/ga4Errors";
import { makeGa4Connection } from "./ga4-test-fixtures";
import { Ga4ReportingService } from "./Ga4ReportingService";

const mocks = vi.hoisted(() => ({
  getByProjectId: vi.fn(),
  runReport:
    vi.fn<(request: Ga4RunReportRequest) => Promise<Ga4RunReportResponse>>(),
}));

vi.mock("@/server/features/ga4/repositories/Ga4ConnectionRepository", () => ({
  Ga4ConnectionRepository: { getByProjectId: mocks.getByProjectId },
}));

vi.mock("@/server/lib/ga4Client", () => ({
  createGa4DataClient: () => ({ runReport: mocks.runReport }),
}));

describe("Ga4ReportingService auth errors", () => {
  beforeEach(() => {
    mocks.getByProjectId.mockResolvedValue(makeGa4Connection());
  });

  it("keeps OAuth reconnect errors when the user grant fails", async () => {
    mocks.runReport.mockRejectedValueOnce(
      new Ga4TokenError("Could not mint a Google Analytics access token."),
    );
    await expect(
      Ga4ReportingService.runReport({
        projectId: "project_1",
        kind: "landing_pages",
      }),
    ).rejects.toMatchObject({ code: "ga4_reconnect_required" });
  });

  it("does not ask to reconnect when service-account authentication fails", async () => {
    mocks.runReport.mockRejectedValueOnce(
      new Ga4TokenError(
        "Google Analytics service-account authentication failed.",
        undefined,
        true,
      ),
    );
    await expect(
      Ga4ReportingService.runReport({
        projectId: "project_1",
        kind: "landing_pages",
      }),
    ).rejects.toMatchObject({
      code: "ga4_upstream_unavailable",
      message: "Google Analytics service-account authentication failed.",
    });
  });

  it("explains when the service account cannot access the mapped property", async () => {
    mocks.runReport.mockRejectedValueOnce(
      new Ga4DataApiError(403, "denied", null, null, true),
    );
    await expect(
      Ga4ReportingService.runReport({
        projectId: "project_1",
        kind: "landing_pages",
      }),
    ).rejects.toMatchObject({
      code: "ga4_property_inaccessible",
      message:
        "The Google Analytics service account does not have access to this property. Grant the service account email Viewer on the GA4 property.",
    });
  });
});
