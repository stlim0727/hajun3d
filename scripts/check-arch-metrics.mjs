#!/usr/bin/env node
/**
 * Objective AST-based Architecture & SOLID Fitness Checker for Hajun Plane 3D.
 *
 * Measures metrics that standard import/export tools (dependency-cruiser, madge)
 * miss while runtime subsystems still use classic scripts & AirplaneGame.prototype mixins:
 *   - God Class size (AirplaneGame.prototype method count & shared mutable `this.*` fields)
 *   - Cross-file Strongly Connected Component (SCC) circular dependencies
 *   - Runtime defensive method guards (`typeof this.x === 'function'`)
 *   - OCP violations: hardcoded aircraft ID & airport ICAO literal comparisons outside registries
 *   - Cyclomatic Complexity, Cognitive Complexity, Maintainability Index, and oversized functions
 *
 * Usage:
 *   node scripts/check-arch-metrics.mjs                  # Ratchet check against scripts/arch-baseline.json
 *   node scripts/check-arch-metrics.mjs --report         # Print full metric tables
 *   node scripts/check-arch-metrics.mjs --update-baseline # Lock current metrics into scripts/arch-baseline.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, '..');
const DEFAULT_BASELINE = path.join(__dirname, 'arch-baseline.json');

const EXCLUDED_FILES = new Set([
  'web/js/three_core_bundle.js',
  'web/js/flightsim_core_bundle.js',
  'web/glb_bundle.js',
  'web/js/build_info.js',
]);

// Declarative registry / spec files where aircraft or airport IDs are expected to live.
const AIRCRAFT_REGISTRY_FILES = new Set([
  'web/js/aircraft_registry.js',
  'web/js/config.js',
]);

const AIRPORT_REGISTRY_FILES = new Set([
  'web/js/spawn_resolver.js',
  'web/js/airports_global.js',
]);

const AIRCRAFT_IDS = new Set([
  'a320', 'a350', 'a380', 'b747', 'b737', 'b738', 'b737_200', 'b737_max8', 'b737_max', 'b737_800',
  'concorde', 'md80', 'md500', 'dc10', 'atr72', 'amphibian', 'ancestor', 'helicopter',
  'cl215', 'MD500',
]);

const AIRPORT_IDS = new Set([
  'gimpo', 'incheon', 'haeundae', 'jeju', 'RKSS', 'RKSI', 'RKPK', 'RKPC', 'RJTT', 'KJFK',
]);

function walkAst(node, visitors, ancestors = []) {
  if (!node || typeof node !== 'object') return;
  if (node.type && visitors[node.type]) visitors[node.type](node, ancestors);
  if (node.type && visitors['*']) visitors['*'](node, ancestors);
  ancestors.push(node);
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'range') continue;
    const val = node[key];
    if (Array.isArray(val)) {
      for (const child of val) {
        if (child && typeof child.type === 'string') walkAst(child, visitors, ancestors);
      }
    } else if (val && typeof val.type === 'string') {
      walkAst(val, visitors, ancestors);
    }
  }
  ancestors.pop();
}

function isFunctionNode(node) {
  return (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression'
  );
}

function isIIFE(node, ancestors) {
  const parent = ancestors[ancestors.length - 1];
  return Boolean(parent && parent.type === 'CallExpression' && parent.callee === node);
}

function getFunctionName(node, ancestors) {
  if (node.id && node.id.name) return node.id.name;
  const parent = ancestors[ancestors.length - 1];
  if (!parent) return '<anonymous>';
  if (parent.type === 'MethodDefinition' && parent.key) {
    return parent.key.name || parent.key.value || '<method>';
  }
  if (parent.type === 'Property' && parent.key) {
    return parent.key.name || parent.key.value || '<prop>';
  }
  if (parent.type === 'VariableDeclarator' && parent.id && parent.id.name) {
    return parent.id.name;
  }
  if (parent.type === 'AssignmentExpression' && parent.left) {
    if (parent.left.type === 'MemberExpression') {
      const obj = parent.left.object.name || (parent.left.object.property && parent.left.object.property.name) || '';
      const prop = parent.left.property && (parent.left.property.name || parent.left.property.value);
      return obj ? `${obj}.${prop}` : `${prop}`;
    }
    if (parent.left.name) return parent.left.name;
  }
  return '<anonymous>';
}

function computeFunctionMetrics(fnNode) {
  let cc = 1;
  let cognitive = 0;
  let maxDepth = 0;
  let operators = 0;
  let operands = 0;
  const distinctOps = new Set();
  const distinctOperands = new Set();

  function traverse(node, depth, isElseIf) {
    if (!node || typeof node !== 'object') return;
    if (node !== fnNode && isFunctionNode(node)) return;

    let nextDepth = depth;
    switch (node.type) {
      case 'IfStatement': {
        cc += 1;
        cognitive += 1 + (isElseIf ? 0 : depth);
        if (depth + 1 > maxDepth) maxDepth = depth + 1;
        traverse(node.test, depth, false);
        traverse(node.consequent, depth + 1, false);
        if (node.alternate) {
          if (node.alternate.type === 'IfStatement') {
            traverse(node.alternate, depth, true);
          } else {
            cognitive += 1;
            traverse(node.alternate, depth + 1, false);
          }
        }
        return;
      }
      case 'ForStatement':
      case 'ForInStatement':
      case 'ForOfStatement':
      case 'WhileStatement':
      case 'DoWhileStatement':
        cc += 1;
        cognitive += 1 + depth;
        nextDepth = depth + 1;
        if (nextDepth > maxDepth) maxDepth = nextDepth;
        break;
      case 'SwitchStatement':
        cognitive += 1 + depth;
        nextDepth = depth + 1;
        if (nextDepth > maxDepth) maxDepth = nextDepth;
        break;
      case 'SwitchCase':
        if (node.test) cc += 1;
        break;
      case 'CatchClause':
      case 'ConditionalExpression':
        cc += 1;
        cognitive += 1 + depth;
        nextDepth = depth + 1;
        if (nextDepth > maxDepth) maxDepth = nextDepth;
        break;
      case 'LogicalExpression':
        if (node.operator === '&&' || node.operator === '||' || node.operator === '??') {
          cc += 1;
          cognitive += 1;
        }
        break;
    }

    if (node.operator) {
      operators++;
      distinctOps.add(node.operator);
    } else if (
      node.type === 'CallExpression' ||
      node.type === 'MemberExpression' ||
      node.type === 'ReturnStatement' ||
      node.type === 'NewExpression'
    ) {
      operators++;
      distinctOps.add(node.type);
    } else if (node.type === 'Identifier') {
      operands++;
      distinctOperands.add(node.name);
    } else if (node.type === 'Literal') {
      operands++;
      distinctOperands.add(String(node.value));
    }

    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'range') continue;
      const val = node[key];
      if (Array.isArray(val)) {
        for (const child of val) {
          if (child && typeof child.type === 'string') traverse(child, nextDepth, false);
        }
      } else if (val && typeof val.type === 'string') {
        traverse(val, nextDepth, false);
      }
    }
  }

  traverse(fnNode.body, 0, false);

  const loc = fnNode.loc.end.line - fnNode.loc.start.line + 1;
  const N = Math.max(1, operators + operands);
  const n = Math.max(2, distinctOps.size + distinctOperands.size);
  const V = N * Math.log2(n);
  const rawMI = 171 - 5.2 * Math.log(Math.max(1, V)) - 0.23 * cc - 16.2 * Math.log(Math.max(1, loc));
  const mi = Math.max(0, Math.min(100, (rawMI * 100) / 171));

  return {
    cc,
    cognitive,
    maxDepth,
    loc,
    params: fnNode.params ? fnNode.params.length : 0,
    mi: Number(mi.toFixed(1)),
  };
}

function listRuntimeFiles(rootDir) {
  const files = ['web/game.js'];
  const jsDir = path.join(rootDir, 'web', 'js');
  for (const name of fs.readdirSync(jsDir).sort()) {
    if (!name.endsWith('.js')) continue;
    const rel = `web/js/${name}`;
    if (EXCLUDED_FILES.has(rel)) continue;
    files.push(rel);
  }
  return files;
}

function computeSCCs(nodes, edgesMap) {
  let idxCounter = 0;
  const indices = new Map();
  const lowlink = new Map();
  const stack = [];
  const onStack = new Set();
  const sccs = [];

  function strongconnect(v) {
    indices.set(v, idxCounter);
    lowlink.set(v, idxCounter);
    idxCounter++;
    stack.push(v);
    onStack.add(v);

    for (const w of edgesMap.get(v) || []) {
      if (!indices.has(w)) {
        strongconnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }
    if (lowlink.get(v) === indices.get(v)) {
      const comp = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1) sccs.push(comp);
    }
  }

  for (const n of nodes) {
    if (!indices.has(n)) strongconnect(n);
  }
  return sccs;
}

export function analyzeRepository(rootDir = DEFAULT_ROOT) {
  const files = listRuntimeFiles(rootDir);
  const fileReports = [];
  const allFunctions = [];
  const protoMethodOwner = new Map();
  const thisPropWrites = new Map();
  const thisPropReads = new Map();
  const fileThisCalls = new Map();

  let typeofThisGuards = 0;
  let aircraftLiteralBranchesTotal = 0;
  let aircraftLiteralBranchesInLogic = 0;
  let airportLiteralBranchesInLogic = 0;

  for (const rel of files) {
    const fullPath = path.join(rootDir, rel);
    const src = fs.readFileSync(fullPath, 'utf8');
    const lines = src.split('\n');
    const sloc = lines.filter((l) => {
      const t = l.trim();
      return t.length > 0 && !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*');
    }).length;

    const guards = (src.match(/typeof\s+this\.[A-Za-z0-9_]+\s*===\s*['"]function['"]/g) || []).length;
    typeofThisGuards += guards;

    let ast;
    try {
      ast = acorn.parse(src, { ecmaVersion: 'latest', locations: true, sourceType: 'script' });
    } catch {
      ast = acorn.parse(src, { ecmaVersion: 'latest', locations: true, sourceType: 'module' });
    }

    const fns = [];
    let protoMethods = 0;
    let domAccesses = 0;
    let windowAccesses = 0;
    let aircraftCmp = 0;
    let airportCmp = 0;
    const thisCalls = new Set();
    fileThisCalls.set(rel, thisCalls);

    walkAst(ast, {
      ClassDeclaration(node) {
        if (node.id && node.id.name === 'AirplaneGame') {
          for (const el of node.body.body) {
            if (el.type === 'MethodDefinition') {
              const name = el.key.name || el.key.value;
              protoMethods++;
              if (!protoMethodOwner.has(name)) protoMethodOwner.set(name, rel);
            }
          }
        }
      },
      CallExpression(node) {
        if (
          node.callee.type === 'MemberExpression' &&
          node.callee.object.name === 'Object' &&
          node.callee.property.name === 'assign' &&
          node.arguments.length >= 2 &&
          node.arguments[0].type === 'MemberExpression' &&
          node.arguments[0].object.name === 'AirplaneGame' &&
          node.arguments[0].property.name === 'prototype'
        ) {
          const obj = node.arguments[1];
          if (obj.type === 'ObjectExpression') {
            for (const prop of obj.properties) {
              if (prop.type === 'Property') {
                const name = prop.key.name || prop.key.value;
                protoMethods++;
                if (!protoMethodOwner.has(name)) protoMethodOwner.set(name, rel);
              }
            }
          }
        }
        if (
          node.callee.type === 'MemberExpression' &&
          node.callee.object.type === 'ThisExpression' &&
          !node.callee.computed &&
          node.callee.property.type === 'Identifier'
        ) {
          thisCalls.add(node.callee.property.name);
        }
      },
      AssignmentExpression(node) {
        if (
          node.left.type === 'MemberExpression' &&
          node.left.object.type === 'MemberExpression' &&
          node.left.object.object.name === 'AirplaneGame' &&
          node.left.object.property.name === 'prototype'
        ) {
          const name = node.left.property.name || node.left.property.value;
          protoMethods++;
          if (!protoMethodOwner.has(name)) protoMethodOwner.set(name, rel);
        }
        if (
          node.left.type === 'MemberExpression' &&
          node.left.object.type === 'ThisExpression' &&
          !node.left.computed &&
          node.left.property.type === 'Identifier'
        ) {
          const p = node.left.property.name;
          if (!thisPropWrites.has(p)) thisPropWrites.set(p, new Set());
          thisPropWrites.get(p).add(rel);
        }
      },
      MemberExpression(node, ancestors) {
        if (node.object.type === 'Identifier' && node.object.name === 'document') domAccesses++;
        if (node.object.type === 'Identifier' && node.object.name === 'window') windowAccesses++;
        if (node.object.type === 'ThisExpression' && !node.computed && node.property.type === 'Identifier') {
          const p = node.property.name;
          const parent = ancestors[ancestors.length - 1];
          const isWrite = parent && parent.type === 'AssignmentExpression' && parent.left === node;
          const isCall = parent && parent.type === 'CallExpression' && parent.callee === node;
          if (!isWrite && !isCall) {
            if (!thisPropReads.has(p)) thisPropReads.set(p, new Set());
            thisPropReads.get(p).add(rel);
          }
        }
      },
      BinaryExpression(node) {
        if (node.operator === '===' || node.operator === '==' || node.operator === '!==' || node.operator === '!=') {
          const vals = [];
          if (node.left.type === 'Literal' && typeof node.left.value === 'string') vals.push(node.left.value);
          if (node.right.type === 'Literal' && typeof node.right.value === 'string') vals.push(node.right.value);
          for (const v of vals) {
            if (AIRCRAFT_IDS.has(v)) {
              aircraftCmp++;
              aircraftLiteralBranchesTotal++;
              if (!AIRCRAFT_REGISTRY_FILES.has(rel)) aircraftLiteralBranchesInLogic++;
            }
            if (AIRPORT_IDS.has(v)) {
              airportCmp++;
              if (!AIRPORT_REGISTRY_FILES.has(rel)) airportLiteralBranchesInLogic++;
            }
          }
        }
      },
      '*'(node, ancestors) {
        if (isFunctionNode(node) && !isIIFE(node, ancestors)) {
          const name = getFunctionName(node, ancestors);
          const m = computeFunctionMetrics(node);
          const entry = { file: rel, name, line: node.loc.start.line, ...m };
          fns.push(entry);
          allFunctions.push(entry);
        }
      },
    });

    fileReports.push({
      file: rel,
      loc: lines.length,
      sloc,
      fns: fns.length,
      protoMethods,
      maxCC: fns.reduce((a, b) => Math.max(a, b.cc), 0),
      maxCog: fns.reduce((a, b) => Math.max(a, b.cognitive), 0),
      maxFnLoc: fns.reduce((a, b) => Math.max(a, b.loc), 0),
      avgMI: Number((fns.length ? fns.reduce((a, b) => a + b.mi, 0) / fns.length : 100).toFixed(1)),
      domAccesses,
      windowAccesses,
      aircraftCmp,
      airportCmp,
      guards,
    });
  }

  const protoFiles = new Set(Array.from(protoMethodOwner.values()));
  const efferent = new Map();
  const afferent = new Map();
  for (const f of protoFiles) {
    efferent.set(f, new Set());
    afferent.set(f, new Set());
  }
  for (const [caller, methods] of fileThisCalls.entries()) {
    if (!protoFiles.has(caller)) continue;
    for (const m of methods) {
      const owner = protoMethodOwner.get(m);
      if (owner && owner !== caller) {
        efferent.get(caller).add(owner);
        afferent.get(owner).add(caller);
      }
    }
  }

  const sccs = computeSCCs(protoFiles, efferent);
  const sccMaxSize = sccs.reduce((m, c) => Math.max(m, c.length), 0);

  const allProps = new Set();
  let propsWrittenByMultiFiles = 0;
  for (const [p, writers] of thisPropWrites.entries()) {
    const protoWriters = [...writers].filter((f) => protoFiles.has(f));
    if (protoWriters.length > 0) allProps.add(p);
    if (protoWriters.length >= 2) propsWrittenByMultiFiles++;
  }
  for (const [p, readers] of thisPropReads.entries()) {
    if ([...readers].some((f) => protoFiles.has(f))) allProps.add(p);
  }

  const maxCyclomaticComplexity = allFunctions.reduce((m, f) => Math.max(m, f.cc), 0);
  const maxCognitiveComplexity = allFunctions.reduce((m, f) => Math.max(m, f.cognitive), 0);
  const functionsWithCC_GE_25 = allFunctions.filter((f) => f.cc >= 25).length;
  const functionsWithLoc_GE_200 = allFunctions.filter((f) => f.loc >= 200).length;

  const metrics = {
    airplaneGameProtoMethods: protoMethodOwner.size,
    airplaneGameDistinctThisProps: allProps.size,
    propsWrittenByMultiFiles,
    sccMaxSize,
    typeofThisGuards,
    aircraftLiteralBranchesInLogic,
    aircraftLiteralBranchesTotal,
    airportLiteralBranchesInLogic,
    maxCyclomaticComplexity,
    maxCognitiveComplexity,
    functionsWithCC_GE_25,
    functionsWithLoc_GE_200,
  };

  return { metrics, fileReports, allFunctions, sccs };
}

export function compareWithBaseline(metrics, baseline) {
  const regressions = [];
  const improvements = [];
  for (const [key, limit] of Object.entries(baseline.thresholds || {})) {
    const actual = metrics[key];
    if (typeof actual !== 'number') continue;
    if (actual > limit) {
      regressions.push({ key, actual, limit, delta: actual - limit });
    } else if (actual < limit) {
      improvements.push({ key, actual, limit, delta: limit - actual });
    }
  }
  return { regressions, improvements };
}

function main() {
  const args = new Set(process.argv.slice(2));
  const { metrics, fileReports, allFunctions, sccs } = analyzeRepository(DEFAULT_ROOT);

  if (args.has('--update-baseline')) {
    const payload = {
      schemaVersion: 1,
      description: 'Ratchet upper-bound thresholds for Hajun Plane 3D architecture metrics. Lower is better.',
      thresholds: metrics,
    };
    fs.writeFileSync(DEFAULT_BASELINE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    console.log(`✔ Updated architecture baseline: ${path.relative(DEFAULT_ROOT, DEFAULT_BASELINE)}`);
    console.log(JSON.stringify(metrics, null, 2));
    return;
  }

  if (args.has('--report')) {
    console.log('=== Architecture Metrics Summary ===');
    console.log(JSON.stringify(metrics, null, 2));
    console.log('\n=== Top 12 Complex Functions ===');
    console.table(
      [...allFunctions]
        .sort((a, b) => b.cc - a.cc)
        .slice(0, 12)
        .map((f) => ({
          file: f.file.replace('web/', ''),
          name: f.name,
          line: f.line,
          LOC: f.loc,
          CC: f.cc,
          Cog: f.cognitive,
          MI: f.mi,
        }))
    );
    console.log('\n=== Strongly Connected Cycles ===');
    console.log(sccs);
    console.log('\n=== Per-File Metrics (top 18 by SLOC) ===');
    console.table(
      [...fileReports]
        .sort((a, b) => b.sloc - a.sloc)
        .slice(0, 18)
        .map((r) => ({
          file: r.file.replace('web/', ''),
          SLOC: r.sloc,
          ProtoM: r.protoMethods,
          MaxCC: r.maxCC,
          MaxCog: r.maxCog,
          AvgMI: r.avgMI,
          AirCmp: r.aircraftCmp,
          AptCmp: r.airportCmp,
          Guards: r.guards,
        }))
    );
    return;
  }

  if (!fs.existsSync(DEFAULT_BASELINE)) {
    console.error(`Missing baseline file: ${DEFAULT_BASELINE}. Run with --update-baseline first.`);
    process.exitCode = 1;
    return;
  }

  const baseline = JSON.parse(fs.readFileSync(DEFAULT_BASELINE, 'utf8'));
  const { regressions, improvements } = compareWithBaseline(metrics, baseline);

  if (regressions.length > 0) {
    console.error('✖ Architecture metric regression(s) detected (exceeds ratchet baseline):');
    for (const r of regressions) {
      console.error(`  - ${r.key}: ${r.actual} > baseline ${r.limit} (+${r.delta})`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(`✔ Architecture metrics passed ratchet gate (${Object.keys(baseline.thresholds).length} metrics checked)`);
  if (improvements.length > 0) {
    console.log('  Improvements since baseline (consider running --update-baseline to lock gains):');
    for (const imp of improvements) {
      console.log(`  ↓ ${imp.key}: ${imp.actual} (was ${imp.limit}, -${imp.delta})`);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
