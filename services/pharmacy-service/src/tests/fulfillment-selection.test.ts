import {test} from 'node:test';import assert from 'node:assert/strict';import {selections,subtractSelection,literalPattern} from '../domain/fulfillment-selection.js';
const a='a'.repeat(24),b='b'.repeat(24);
test('manual selections normalized and sorted',()=>assert.deepEqual(selections([{lotId:b,quantity:'1'},{lotId:a,quantity:'0.25'}]),[{lotId:a,quantity:'0.250'},{lotId:b,quantity:'1.000'}]));
test('reject duplicate lots and caller fields',()=>{assert.throws(()=>selections([{lotId:a,quantity:'1'},{lotId:a,quantity:'1'}]));assert.throws(()=>selections([{lotId:a,quantity:'1',paid:true}]));});
test('partial consumption exact remaining',()=>assert.deepEqual(subtractSelection([{lotId:a,quantity:'2'},{lotId:b,quantity:'1'}],[{lotId:a,quantity:'0.125'},{lotId:b,quantity:'1'}]),[{lotId:a,quantity:'1.875'}]));
test('reject overdispensing and foreign lot',()=>{assert.throws(()=>subtractSelection([{lotId:a,quantity:'1'}],[{lotId:a,quantity:'1.001'}]));assert.throws(()=>subtractSelection([{lotId:a,quantity:'1'}],[{lotId:b,quantity:'1'}]));});
test('search characters are literal',()=>{const r=new RegExp(literalPattern('a.*[b]'));assert.equal(r.test('aZZb'),false);assert.equal(r.test('a.*[b]'),true);});
