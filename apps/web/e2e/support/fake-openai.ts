/**
 * A local stand-in for the OpenAI Responses API, for the Run AI e2e tests.
 *
 * The Next.js app's OpenAI SDK is pointed here with OPENAI_BASE_URL (set by
 * scripts/lib/next_test_server.sh), so the tests run the real route, SDK and
 * Lingua gate without a key, cost or any data leaving the machine. Answers are
 * fixed: layer-1 labels for a plain request, a company profile for one that
 * asks for web search. Global setup starts it on E2E_OPENAI_PORT.
 */
import { createServer, type Server } from "node:http";

export const FAKE_AI_SUMMARY = "E2E fake AI summary";

const LABELS = {
  description_usable: true, hard_fail: false, hard_fail_kind: "none", hard_fail_evidence: "",
  german_required: false, german_evidence: "", role_type: "fullstack_balanced", stack_fit: "strong",
  seniority: "mid", backend_language_ask: "js_only", ai_product_work: false, english_team: "true",
  stack: "Node.js", stack_matched: ["Node.js"], stack_missing: [], summary: FAKE_AI_SUMMARY, watch_outs: "none",
};
const COMPANY = {
  business: "E2E fake company profile", product_type: "b2b_saas", vertical: "logistics", markets: "europe",
  markets_detail: "", is_recruiter_for_other_company: false, sources: ["https://example.com"],
};

export function startFakeOpenAi(port: number): Promise<Server> {
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      let body: { tools?: unknown; model?: string } = {};
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        res.writeHead(400).end();
        return;
      }
      const answer = body.tools ? COMPANY : LABELS;
      const data = JSON.stringify({
        id: "resp_e2e", object: "response", created_at: 0, status: "completed", model: body.model,
        output: [{
          type: "message", id: "msg_e2e", role: "assistant", status: "completed",
          content: [{ type: "output_text", text: JSON.stringify(answer), annotations: [] }],
        }],
        usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 },
      });
      res.writeHead(200, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) });
      res.end(data);
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
