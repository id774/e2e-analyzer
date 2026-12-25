'use strict';

// 引き継ぎ資料の期待値。サーバーの計算ロジックには依存しない。
module.exports = [
  { id: 'C01', qty: 1, code: '',        payment: 'card',    total: 1300, count: 1, status: '完了' },
  { id: 'C02', qty: 1, code: 'SAVE200', payment: 'card',    total: 1100, count: 1, status: '完了' },
  { id: 'C03', qty: 2, code: '',        payment: 'card',    total: 2000, count: 1, status: '完了' },
  { id: 'C04', qty: 2, code: 'SAVE200', payment: 'card',    total: 1800, count: 1, status: '完了' },
  { id: 'C05', qty: 1, code: '',        payment: 'cod',     total: 1400, count: 1, status: '完了' },
  { id: 'C06', qty: 1, code: 'SAVE200', payment: 'cod',     total: 1200, count: 1, status: '完了' },
  { id: 'C07', qty: 2, code: '',        payment: 'cod',     total: 2100, count: 1, status: '完了' },
  { id: 'C08', qty: 2, code: 'SAVE200', payment: 'cod',     total: 1900, count: 1, status: '完了' },
  { id: 'C09', qty: 1, code: '',        payment: 'decline', total: 1300, count: 0, status: '失敗' },
  { id: 'C10', qty: 2, code: 'SAVE200', payment: 'decline', total: 1800, count: 0, status: '失敗' },
  { id: 'C11', qty: 1, code: 'INVALID', payment: 'card',    total: 1300, count: 1, status: '完了' },
  { id: 'C12', qty: 2, code: 'INVALID', payment: 'cod',     total: 2100, count: 1, status: '完了' },
];
