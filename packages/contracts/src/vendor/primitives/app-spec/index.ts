// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

export { checkDocument } from './check.js';
export { appCategories, type AppRight } from './access.js';
export type { AppFacts } from './rules.js';
export { readDocument } from './read.js';
export type * from './document.js';
export { originOf, resolveDocument, type AppOrigins, type AppPlace, type ResolvedDocument } from './resolve.js';
export {
  compareRights, describeRight, hashRights, keepRights, previewRights, rightsOf, type Right, type RightChange, type RightKind,
  type RightLine,
} from './rights.js';
export { appDocumentSchema, appSpecVersionOf, environmentsOf, isSecretSetting } from './form.js';
export {
  appRules, compareIssues, describeIssue, issueOf, newestAppSpecVersion, type AppIssue, type AppIssueCode, type AppIssueLevel,
  type AppRule,
} from './issues.js';
