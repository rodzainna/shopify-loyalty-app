import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAX_THRESHOLD } from "./limits";
import { MEASURES, PERCENT_STACKINGS } from "./types";

// The database repeats a few shared lists and limits in CHECK constraints. These
// tests fail if the SQL and the shared code drift apart on the measures, the
// percent stacking modes, the threshold limit and the spend limit.

// What a constraint looks like after every migration has run: its last ADD, unless
// a later DROP removed it. Gives the text after the name, such as `CHECK (...)`.
function finalDefinition(sql: string, constraint: string): string | undefined {
  const events = [
    ...sql.matchAll(
      new RegExp(`(ADD|DROP) CONSTRAINT "${constraint}"([^;]*);`, "g"),
    ),
  ];
  const last = events.at(-1);
  return last?.[1] === "ADD" ? last[2] : undefined;
}

// Statements that change a check constraint in a form finalDefinition does not
// read (several clauses in one ALTER, IF EXISTS, a rename). It would misread them
// without a sound, so a migration that uses one fails the test below and the helper
// is extended on purpose.
function unreadableConstraintStatements(sql: string): string[] {
  const readable =
    /^ALTER TABLE "\w+" (ADD CONSTRAINT "\w+" CHECK \(.*\)|DROP CONSTRAINT "\w+")$/s;
  return sql
    .split(";")
    .map((statement) =>
      statement
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .trim(),
    )
    .filter((statement) => /CONSTRAINT/.test(statement))
    .filter(
      (statement) =>
        !/FOREIGN KEY|PRIMARY KEY|UNIQUE/.test(statement) &&
        !readable.test(statement),
    );
}

const migrations = new URL("../../prisma/migrations/", import.meta.url);
const allSql = readdirSync(migrations, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()
  .map((name) =>
    readFileSync(new URL(`${name}/migration.sql`, migrations), "utf8"),
  )
  .join("\n");

const listIn = (definition: string | undefined): string[] =>
  [...(definition ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1] ?? "");

const limitIn = (definition: string | undefined): number | undefined => {
  const match = /<=\s*(\d+)/.exec(definition ?? "");
  return match?.[1] ? Number(match[1]) : undefined;
};

describe("finalDefinition", () => {
  const add = (name: string, rule: string) =>
    `ALTER TABLE "T" ADD CONSTRAINT "${name}" CHECK (${rule});`;
  const drop = (name: string) => `ALTER TABLE "T" DROP CONSTRAINT "${name}";`;

  it("reads a constraint that was added once", () => {
    expect(finalDefinition(add("c", "a > 1"), "c")).toContain("a > 1");
  });

  it("reads the last definition when a later migration re-creates it", () => {
    const sql = [add("c", "a > 1"), drop("c"), add("c", "a > 2")].join("\n");
    expect(finalDefinition(sql, "c")).toContain("a > 2");
  });

  it("gives nothing when a later migration dropped it", () => {
    const sql = [add("c", "a > 1"), drop("c")].join("\n");
    expect(finalDefinition(sql, "c")).toBeUndefined();
  });

  it("gives nothing for a constraint that never existed", () => {
    expect(finalDefinition(add("c", "a > 1"), "other")).toBeUndefined();
  });
});

describe("unreadableConstraintStatements", () => {
  it("accepts a single ADD or DROP of a check", () => {
    const sql = `ALTER TABLE "T" ADD CONSTRAINT "c" CHECK ("a" > 1);\nALTER TABLE "T" DROP CONSTRAINT "c";`;
    expect(unreadableConstraintStatements(sql)).toEqual([]);
  });

  it("flags several clauses in one ALTER", () => {
    const sql = `ALTER TABLE "T" DROP CONSTRAINT "c", ADD CONSTRAINT "c" CHECK ("a" > 2);`;
    expect(unreadableConstraintStatements(sql)).toHaveLength(1);
  });

  it("flags DROP CONSTRAINT IF EXISTS and renames", () => {
    expect(
      unreadableConstraintStatements(
        `ALTER TABLE "T" DROP CONSTRAINT IF EXISTS "c";`,
      ),
    ).toHaveLength(1);
    expect(
      unreadableConstraintStatements(
        `ALTER TABLE "T" RENAME CONSTRAINT "c" TO "d";`,
      ),
    ).toHaveLength(1);
  });

  it("leaves keys and foreign keys alone", () => {
    const sql = `CREATE TABLE "T" ("id" TEXT NOT NULL, CONSTRAINT "T_pkey" PRIMARY KEY ("id"));\nALTER TABLE "L" ADD CONSTRAINT "L_fkey" FOREIGN KEY ("a") REFERENCES "T"("id");`;
    expect(unreadableConstraintStatements(sql)).toEqual([]);
  });
});

describe("database checks that repeat shared code", () => {
  it("are all written in a form this test can read", () => {
    expect(unreadableConstraintStatements(allSql)).toEqual([]);
  });

  it("allow exactly the measures the app knows", () => {
    const definition = finalDefinition(allSql, "Campaign_measure_check");
    expect(listIn(definition).sort()).toEqual([...MEASURES].sort());
  });

  it("allow exactly the percent stacking modes the app knows", () => {
    const definition = finalDefinition(
      allSql,
      "ShopSettings_percentStacking_check",
    );
    expect(listIn(definition).sort()).toEqual([...PERCENT_STACKINGS].sort());
  });

  it("cap a threshold at the shared limit", () => {
    expect(limitIn(finalDefinition(allSql, "Level_threshold_check"))).toBe(
      MAX_THRESHOLD,
    );
  });

  it("cap spend at the largest number JavaScript holds exactly", () => {
    for (const name of [
      "OrderContribution_amounts_check",
      "Refund_amounts_check",
    ]) {
      expect(limitIn(finalDefinition(allSql, name))).toBe(
        Number.MAX_SAFE_INTEGER,
      );
    }
  });
});
