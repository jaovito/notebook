export type { NotebookAccess } from "@caderno/backend/integrations";

export function result(data: Record<string, unknown>, isError = false) {
  return {
    isError,
    structuredContent: data,
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
  };
}
