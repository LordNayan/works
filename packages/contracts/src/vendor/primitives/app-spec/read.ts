// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

import type { AppDocument } from './document.js';
import { checkForm } from './form.js';

/**
 * The document with its types. The notes of its author and keys for other readers are left out, so that nothing can act
 * on them. Undefined if a value has a wrong form or the version is newer than this package: `checkDocument` says what it
 * is. Other mistakes do not matter here, so check the document first. The document of `resolveDocument` can be read in
 * the same way.
 */
export function readDocument(document: unknown): AppDocument | undefined {
  const { findings, value } = checkForm(document);
  return findings.some(({ issue }) => issue.level === 'error') ? undefined : value as AppDocument;
}
