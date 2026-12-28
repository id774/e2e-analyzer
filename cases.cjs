// cases.cjs: Expected results of the sample checkout cases.
//
// Description:
// Lists the twelve purchase cases and their expected values, independently of
// the calculation in the sample shop.
//
// Author: Masahiro Eguchi
// Author: id774 (More info: https://id774.net)
// Source Code: https://github.com/id774/e2e-analyzer
// License: The MIT License.
// Contact: idnanashi@gmail.com
//
// Version History:
// v1.0 2026-12-28
//      Initial release.

'use strict';

// Expected values from the handover material. They do not depend on the
// server's calculation logic.
module.exports = [
  { id: 'C01', qty: 1, code: '',        payment: 'card',    total: 1300, count: 1, status: 'completed' },
  { id: 'C02', qty: 1, code: 'SAVE200', payment: 'card',    total: 1100, count: 1, status: 'completed' },
  { id: 'C03', qty: 2, code: '',        payment: 'card',    total: 2000, count: 1, status: 'completed' },
  { id: 'C04', qty: 2, code: 'SAVE200', payment: 'card',    total: 1800, count: 1, status: 'completed' },
  { id: 'C05', qty: 1, code: '',        payment: 'cod',     total: 1400, count: 1, status: 'completed' },
  { id: 'C06', qty: 1, code: 'SAVE200', payment: 'cod',     total: 1200, count: 1, status: 'completed' },
  { id: 'C07', qty: 2, code: '',        payment: 'cod',     total: 2100, count: 1, status: 'completed' },
  { id: 'C08', qty: 2, code: 'SAVE200', payment: 'cod',     total: 1900, count: 1, status: 'completed' },
  { id: 'C09', qty: 1, code: '',        payment: 'decline', total: 1300, count: 0, status: 'failed' },
  { id: 'C10', qty: 2, code: 'SAVE200', payment: 'decline', total: 1800, count: 0, status: 'failed' },
  { id: 'C11', qty: 1, code: 'INVALID', payment: 'card',    total: 1300, count: 1, status: 'completed' },
  { id: 'C12', qty: 2, code: 'INVALID', payment: 'cod',     total: 2100, count: 1, status: 'completed' },
];
