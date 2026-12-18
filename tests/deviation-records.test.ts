import { describe, expect, it } from "vitest";
import { keptUntil } from "../src/lib/deviation.ts";
import { openDeviation, type DeviationInput } from "../src/lib/deviation-work.ts";
import { DEVIATION_TABLES } from "../src/lib/store/deviation-schema.ts";
import { addHours, cairoMinute } from "../src/lib/time.ts";
import { makeWorld, type World } from "./helpers.ts";

const T0 = "2026-12-14T08:00:00.000Z";
const batch = (expiry: string) => ({ expiry }) as Parameters<typeof keptUntil>[0]["batches"][number];
const input = (w: World): DeviationInput => ({
  planned: false, title: "Store temperature above 25 °C overnight", details: "The data logger in the store read up to 29 °C between 01:00 and 05:00.", department: "PU", ownerId: w.controller.id, number: "", ownRef: "", issueId: null,
  origin: "internal", type: "procedure", foundAt: cairoMinute(T0), happenedOn: "", finder: "Ahmed Samir", against: "QAS015, Storage", immediate: "The air conditioner was restarted and the stock checked.", registered: "no", maker: "", extRef: "",
  lasted: "", highest: "", lowest: "", condition: "", reason: "", startsAt: "", lasts: "", controls: "",
  batches: [{ product: "Satocal", batch: "2612A", quantity: "40 packs", expiry: "11/2028" }],
});

describe("DV-11 how long a deviation is kept", () => {
  it("DV-11 five years after it closes, or a year after the last batch it touches expires, whichever is later", () => {
    expect(keptUntil({ closed_on: null, batches: [batch("06/2033")] })).toBeNull();
    // No batch, or batches that expire early: five years from the closing.
    expect(keptUntil({ closed_on: "2026-12-14", batches: [] })).toBe("2031-12-14");
    expect(keptUntil({ closed_on: "2026-12-14", batches: [batch("03/2027")] })).toBe("2031-12-14");
    // A pack expires at the end of its month, so the year runs from the first day of the next one.
    expect(keptUntil({ closed_on: "2026-12-14", batches: [batch("06/2033")] })).toBe("2034-07-01");
    // The last of several batches sets it, whatever order they were added in.
    expect(keptUntil({ closed_on: "2026-12-14", batches: [batch("01/2034"), batch("11/2035"), batch("03/2027")] })).toBe("2036-12-01");
  });

  it("DV-11 nothing recorded on a deviation is ever deleted", async () => {
    const w = await makeWorld();
    const id = openDeviation(w.db, w.rep, input(w), addHours(T0, 0));
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM dv_batches WHERE record_id = ?").get(id)).toEqual({ n: 1 });
    expect(() => w.db.prepare("DELETE FROM qa_records WHERE id = ?").run(id)).toThrow(/never deleted/);
    const holding = DEVIATION_TABLES.filter((t) => (w.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE record_id = ?`).get(id) as { n: number }).n > 0);
    expect(holding).toEqual(expect.arrayContaining(["dv_deviations", "dv_batches"]));
    for (const table of holding) expect(() => w.db.prepare(`DELETE FROM ${table} WHERE record_id = ?`).run(id), table).toThrow("A deviation and its records are never deleted.");
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM dv_deviations WHERE record_id = ?").get(id)).toEqual({ n: 1 });
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM dv_batches WHERE record_id = ?").get(id)).toEqual({ n: 1 });
  });
});
