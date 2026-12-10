import type { SQL } from "bun";
import type { ProbeRepository } from "../../../application/ports/repositories/probe.repository";
import { evaluateOperation } from "../../../domain/policies/probe-operation.policy";
import type {
  ProbePage,
  Receipt,
} from "../../../domain/value-objects/probe-state.value-object";

function requiredPage(rows: ProbePage[]): ProbePage {
  const page = rows[0];

  if (!page) {
    throw new Error("The MCP fixture migration is required.");
  }

  return page;
}

export function postgresProbe(database: SQL): ProbeRepository {
  return {
    async read() {
      return requiredPage(
        await database<
          ProbePage[]
        >`SELECT revision, shape FROM mcp_probe.page WHERE id = 1`,
      );
    },
    apply(operation) {
      return database.begin(async (tx) => {
        const page = requiredPage(
          await tx<
            ProbePage[]
          >`SELECT revision, shape FROM mcp_probe.page WHERE id = 1 FOR UPDATE`,
        );

        const [previous] = await tx<Receipt[]>`
          SELECT base_revision AS "baseRevision", shape, revision FROM mcp_probe.receipts
          WHERE operation_id = ${operation.operationId}
        `;
        const result = evaluateOperation(page, previous, operation);

        if (result.outcome === "committed" && !previous) {
          await tx`UPDATE mcp_probe.page SET revision = ${result.revision}, shape = ${operation.shape} WHERE id = 1`;
          await tx`
            INSERT INTO mcp_probe.receipts(operation_id, base_revision, shape, revision)
            VALUES (${operation.operationId}, ${operation.baseRevision}, ${operation.shape}, ${result.revision})
          `;
        }

        return result;
      });
    },
  };
}
