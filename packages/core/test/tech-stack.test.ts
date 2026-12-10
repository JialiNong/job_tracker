import { describe, expect, it } from "vitest";
import { normalizeTechStack, techStackFromText } from "../src/index.js";

describe("techStackFromText", () => {
  it("splits frontend and backend", () => {
    const s = techStackFromText("We use React, Next.js and TypeScript on the frontend, Node.js (NestJS) and Java/Spring in the backend.");
    expect(s.frontend).toEqual(["React", "Next.js"]);
    expect(s.backend).toEqual(["Node.js", "NestJS", "Java", "Spring"]);
  });

  it("does not read JavaScript as Java or React Native as React", () => {
    const s = techStackFromText("JavaScript, React Native");
    expect(s.frontend).toEqual(["React Native"]);
    expect(s.backend).toEqual([]);
  });

  it("needs list context for ambiguous words", () => {
    expect(techStackFromText("Go beyond and express yourself in spring.").backend).toEqual([]);
    expect(techStackFromText("Let's go-to market with Express interest").backend).toEqual([]);
    expect(techStackFromText("Backend in Go, Python and Express.js").backend).toEqual(["Express", "Python", "Go"]);
    expect(techStackFromText("Golang microservices").backend).toEqual(["Go"]);
    expect(techStackFromText("Spring Boot services").backend).toEqual(["Spring"]);
  });

  it("does not read the verb react, and knows React-Native", () => {
    expect(techStackFromText("You will react quickly to incidents").frontend).toEqual([]);
    expect(techStackFromText("React-Native app").frontend).toEqual(["React Native"]);
    expect(techStackFromText("reactjs, react.js").frontend).toEqual(["React"]);
  });

  it("reads every common React / Node spelling, not a bare Node", () => {
    expect(techStackFromText("ReactJS and React.JS").frontend).toEqual(["React"]);
    expect(techStackFromText("nodejs").backend).toEqual(["Node.js"]);
    expect(techStackFromText("node.js").backend).toEqual(["Node.js"]);
    expect(techStackFromText("Nodejs, NodeJS").backend).toEqual(["Node.js"]);
    expect(techStackFromText("Node, Python").backend).toEqual(["Node.js", "Python"]);
    expect(techStackFromText("Kubernetes Node pools").backend).toEqual([]);
    expect(normalizeTechStack(["ReactJS", "nodejs"])).toEqual({ frontend: ["React"], backend: ["Node.js"] });
  });

  it("reads Go / Express in bullet lists", () => {
    expect(techStackFromText("- Go\n- PostgreSQL").backend).toEqual(["Go"]);
    expect(techStackFromText("Stack:\nExpress\nRedis").backend).toEqual(["Express"]);
  });

  it("understands und / oder / sowie list words", () => {
    expect(techStackFromText("Python und Go sowie Express und mehr").backend).toEqual(["Express", "Python", "Go"]);
  });

  it("caps JD sides", () => {
    const jd = "Node.js, NestJS, Express.js, Fastify, Java, Spring Boot, Kotlin, Python, Django, FastAPI, PHP";
    expect(techStackFromText(jd).backend).toHaveLength(8);
  });

  it("is empty for an empty JD", () => {
    expect(techStackFromText("")).toEqual({ frontend: [], backend: [] });
    expect(techStackFromText(null)).toEqual({ frontend: [], backend: [] });
  });
});

describe("normalizeTechStack", () => {
  it("cleans the object form (arrays or comma strings)", () => {
    expect(normalizeTechStack({ frontend: [" React ", "react", "", 3], backend: "Node.js, Python" }))
      .toEqual({ frontend: ["React"], backend: ["Node.js", "Python"] });
  });

  it("caps items and length", () => {
    const many = Array.from({ length: 20 }, (_, i) => `T${i}`);
    expect(normalizeTechStack({ frontend: many })!.frontend).toHaveLength(8);
    expect(normalizeTechStack({ backend: ["x".repeat(100)] })!.backend[0]).toHaveLength(40);
  });

  it("sorts a flat list into sides", () => {
    expect(normalizeTechStack(["Vue", "Kotlin", "Kubernetes"])).toEqual({ frontend: ["Vue"], backend: ["Kotlin"] });
    expect(normalizeTechStack("Angular, PHP")).toEqual({ frontend: ["Angular"], backend: ["PHP"] });
  });

  it("keeps Go / Express / Spring in a flat list, alone or last", () => {
    expect(normalizeTechStack(["Python", "Go"])).toEqual({ frontend: [], backend: ["Python", "Go"] });
    expect(normalizeTechStack(["Express"])).toEqual({ frontend: [], backend: ["Express"] });
    expect(normalizeTechStack(["Spring", "Java"])).toEqual({ frontend: [], backend: ["Spring", "Java"] });
    expect(normalizeTechStack("Kotlin, Go")).toEqual({ frontend: [], backend: ["Kotlin", "Go"] });
    expect(normalizeTechStack(["Spring Boot", "Golang"])).toEqual({ frontend: [], backend: ["Spring", "Go"] });
  });

  it("drops zero-width and bidi-override characters", () => {
    expect(normalizeTechStack({ frontend: ["Re\u200Bact\u202E"] })).toEqual({ frontend: ["React"], backend: [] });
  });

  it("returns null when nothing is left", () => {
    expect(normalizeTechStack(null)).toBeNull();
    expect(normalizeTechStack({})).toBeNull();
    expect(normalizeTechStack({ frontend: [], backend: "" })).toBeNull();
    expect(normalizeTechStack(42)).toBeNull();
  });
});
