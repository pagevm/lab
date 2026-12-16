// Dependency-free ESM reference parser and validator for wellmanifest/scope v0.2.0.
//
// scope://<domain>/<org>/<project>[/<workspace>[/<user>]]
// service://<scope>[/<service>]  (a scope URI plus exactly one trailing service segment)

const DOMAIN_PATTERN = "[a-z0-9][a-z0-9.-]{0,62}";
const LABEL_PATTERN = "[a-z0-9][a-z0-9-]{0,62}";

export const PROJECT_PATH_RE = new RegExp(
  `^(${DOMAIN_PATTERN})/(${LABEL_PATTERN})/(${LABEL_PATTERN})(?:/(${LABEL_PATTERN})(?:/(${LABEL_PATTERN}))?)?$`,
);
export const SCOPE_RE = new RegExp(
  `^scope://(${DOMAIN_PATTERN})/(${LABEL_PATTERN})/(${LABEL_PATTERN})(?:/(${LABEL_PATTERN})(?:/(${LABEL_PATTERN}))?)?$`,
);
export const SERVICE_RE = new RegExp(
  `^service://(${DOMAIN_PATTERN})/(${LABEL_PATTERN})/(${LABEL_PATTERN})(?:/(${LABEL_PATTERN}))?(?:/(${LABEL_PATTERN}))?/(${LABEL_PATTERN})$`,
);

export const SECRET_KEYS = new Set([
  "cookie",
  "cookies",
  "credential",
  "credentials",
  "password",
  "privatekey",
  "private_key",
  "secret",
  "session_key",
  "token",
  "access_token",
  "refresh_token",
  "api_key",
]);

export const ALLOWED_REF_FIELDS = new Set([
  "credential_refs",
  "derived_from_credential_ref",
  "derived_credential_ref",
]);

export const SECRET_VALUE_PREFIXES = [
  "pa_at_",
  "pa_sess_",
  "lk_svc_",
  "lk_sess_",
  "lk_exec_",
  "tmrcpt1.",
  "sk-ant-",
  "sk-",
];

export class ScopeError extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`);
    this.name = "ScopeError";
    this.code = code;
  }
}

function checkDomain(domain, code) {
  if (domain.includes("..") || domain.endsWith(".") || domain.endsWith("-")) {
    throw new ScopeError(code, `Invalid domain segment ${domain}`);
  }
}

function checkLabel(label, name, code) {
  if (label.endsWith("-")) {
    throw new ScopeError(code, `Invalid ${name} segment ${label}`);
  }
}

function scopeFromGroups(groups, code) {
  const [domain, org, project, workspace = null, user = null] = groups;
  checkDomain(domain, code);
  checkLabel(org, "org", code);
  checkLabel(project, "project", code);
  if (workspace !== null) checkLabel(workspace, "workspace", code);
  if (user !== null) checkLabel(user, "user", code);
  const scope = { domain, org, project, workspace, user };
  return finalizeScope(scope);
}

function finalizeScope(scope, includeProjectScope = true) {
  const segments = [scope.domain, scope.org, scope.project];
  if (scope.workspace !== null && scope.workspace !== undefined) segments.push(scope.workspace);
  if (scope.user !== null && scope.user !== undefined) segments.push(scope.user);
  scope.segments = segments;
  scope.tier = segments.length === 5 ? "user" : segments.length === 4 ? "workspace" : "project";
  scope.isProject = scope.tier === "project";
  scope.isWorkspace = scope.tier === "workspace";
  scope.isUser = scope.tier === "user";
  scope.path = segments.join("/");
  scope.projectPath = `${scope.domain}/${scope.org}/${scope.project}`;
  scope.uri = `scope://${scope.path}`;
  scope.projectScope = includeProjectScope
    ? finalizeScope(
        {
          domain: scope.domain,
          org: scope.org,
          project: scope.project,
          workspace: null,
          user: null,
        },
        false,
      )
    : null;
  scope.parent =
    scope.tier === "project"
      ? null
      : scope.tier === "workspace"
        ? scope.projectScope
        : finalizeScope(
            {
              domain: scope.domain,
              org: scope.org,
              project: scope.project,
              workspace: scope.workspace,
              user: null,
            },
            false,
          );
  scope.isAncestorOf = (other) => {
    if (!other || !Array.isArray(other.segments)) return false;
    return (
      other.segments.length >= segments.length &&
      segments.every((segment, index) => other.segments[index] === segment)
    );
  };
  return scope;
}

export function parseScope(value) {
  if (typeof value !== "string") {
    throw new ScopeError("SCOPE-URI-001", "Scope must be a string");
  }
  const text = value.trim();
  const match = SCOPE_RE.exec(text);
  if (!match) {
    throw new ScopeError(
      "SCOPE-URI-001",
      `Expected scope://<domain>/<org>/<project>[/<workspace>[/<user>]], got ${value}`,
    );
  }
  return scopeFromGroups(match.slice(1), "SCOPE-URI-001");
}

export function parseServiceRef(value) {
  if (typeof value !== "string") {
    throw new ScopeError("SCOPE-URI-002", "Service reference must be a string");
  }
  const text = value.trim();
  const match = SERVICE_RE.exec(text);
  if (!match) {
    throw new ScopeError(
      "SCOPE-URI-002",
      `Expected service://<domain>/<org>/<project>[/<workspace>[/<user>]]/<service>, got ${value}`,
    );
  }
  const [, domain, org, project, workspace = null, user = null, service] = match;
  checkLabel(service, "service", "SCOPE-URI-002");
  const scope = scopeFromGroups([domain, org, project, workspace, user], "SCOPE-URI-002");
  return { scope, service, tier: scope.tier, uri: `service://${scope.path}/${service}` };
}

export function parseProjectPath(value) {
  if (typeof value !== "string") {
    throw new ScopeError("SCOPE-PATH-001", "Project path must be a string");
  }
  const text = value.trim();
  if (text.includes("://") || text.startsWith("/") || text.endsWith("/") || text.split("/").includes("..")) {
    throw new ScopeError("SCOPE-PATH-001", `Invalid project path ${value}`);
  }
  const match = PROJECT_PATH_RE.exec(text);
  if (!match) {
    throw new ScopeError(
      "SCOPE-PATH-001",
      `Expected <domain>/<org>/<project>[/<workspace>[/<user>]], got ${value}`,
    );
  }
  return scopeFromGroups(match.slice(1), "SCOPE-PATH-001");
}

function isForbiddenKey(key) {
  const normalized = key.trim().toLowerCase().replace(/-/g, "_");
  if (ALLOWED_REF_FIELDS.has(normalized)) return false;
  return (
    SECRET_KEYS.has(normalized) ||
    normalized.endsWith("_token") ||
    normalized.endsWith("_secret") ||
    normalized.endsWith("_password") ||
    normalized.endsWith("_api_key")
  );
}

export function assertSecretFree(obj, path = "$") {
  if (Array.isArray(obj)) {
    obj.forEach((item, index) => assertSecretFree(item, `${path}[${index}]`));
    return;
  }
  if (obj && typeof obj === "object") {
    for (const [key, value] of Object.entries(obj)) {
      if (isForbiddenKey(key)) {
        throw new ScopeError("SCOPE-SECRET-001", `Forbidden secret key ${key} at ${path}`);
      }
      assertSecretFree(value, `${path}.${key}`);
    }
    return;
  }
  if (typeof obj === "string") {
    const trimmed = obj.trim();
    for (const prefix of SECRET_VALUE_PREFIXES) {
      if (trimmed.startsWith(prefix)) {
        throw new ScopeError("SCOPE-SECRET-001", `Secret-like token prefix ${prefix} at ${path}`);
      }
    }
  }
}
