import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { SavedDecision } from '@funding-guard/contracts';
import type { DependencyEdge, TransferEvaluation } from '@funding-guard/domain';
import { accountLabel, usd } from '../portfolio/format';
import { Positions } from './Assessment';

const types = ['OBLIGATION', 'MILESTONE', 'RECEIPT'] as const;
type NodeType = (typeof types)[number];
type RippleNode = { type: NodeType; id: string };
const nodeKey = (type: NodeType, id: string) => type + ':' + id;
const typeLabel = { OBLIGATION: 'Obligation', MILESTONE: 'Milestone', RECEIPT: 'Expected receipt' };
const edgeFrom = (edge: DependencyEdge) => nodeKey(edge.fromNodeType, edge.fromNodeId);
const edgeTo = (edge: DependencyEdge) => nodeKey(edge.toNodeType, edge.toNodeId);

function rippleGraph(evaluation: TransferEvaluation | undefined) {
  const exposure = evaluation?.valid ? evaluation.postTransferExposure : null;
  const edges = exposure?.dependencies ?? [];
  const nodes = new Map<string, RippleNode>();
  function add(type: NodeType, id: string) {
    nodes.set(nodeKey(type, id), { type, id });
  }
  for (const edge of edges) {
    add(edge.fromNodeType, edge.fromNodeId);
    add(edge.toNodeType, edge.toNodeId);
  }
  for (const id of exposure?.potentiallyAffectedObligationIds ?? []) add('OBLIGATION', id);
  for (const id of exposure?.affectedMilestoneIds ?? []) add('MILESTONE', id);
  for (const id of exposure?.receipts.receiptIds ?? []) add('RECEIPT', id);
  const groups = types.map((type) => ({
    type,
    overview: [...nodes.values()].filter((node) => node.type === type).slice(0, 3),
  }));
  const visible = new Set(
    groups.flatMap(({ overview }) => overview.map(({ type, id }) => nodeKey(type, id))),
  );
  return {
    nodes,
    edges,
    groups,
    visible,
    overviewEdges: edges.filter((edge) => visible.has(edgeFrom(edge)) && visible.has(edgeTo(edge))),
  };
}

type Bounds = { left: number; right: number; middleY: number };
function edgePath(from: Bounds, to: Bounds) {
  if (to.left > from.right + 4) {
    const middleX = (from.right + to.left) / 2;
    return `M ${from.right} ${from.middleY} C ${middleX} ${from.middleY}, ${middleX} ${to.middleY}, ${to.left - 3} ${to.middleY}`;
  }
  // Keep same-column and stacked connections in the outer gutter.
  const gutter = Math.max(from.right, to.right) + 10;
  return `M ${from.right} ${from.middleY} H ${gutter} V ${to.middleY} H ${to.right + 4}`;
}

export function RippleMap({
  decision,
  alternative,
}: {
  decision: SavedDecision;
  alternative: TransferEvaluation | undefined;
}) {
  const hasProposal = decision.inputs.request.transfers.length > 0;
  const [useAlternative, setUseAlternative] = useState(!hasProposal);
  const [chosen, setChosen] = useState('');
  const isAlternative = useAlternative && alternative !== undefined;
  const evaluation = isAlternative
    ? alternative
    : hasProposal
      ? decision.results.original
      : undefined;
  const graph = useMemo(() => rippleGraph(evaluation), [evaluation]);
  const selected = graph.nodes.get(chosen) ?? graph.nodes.values().next().value;
  const map = useRef<HTMLDivElement>(null);
  const marker = useId();
  const [layout, setLayout] = useState<{
    graph: typeof graph;
    paths: { id: string; d: string }[];
  } | null>(null);
  const paths = layout?.graph === graph ? layout.paths : [];
  useEffect(() => {
    const element = map.current;
    if (!element) return;
    const buttons = new Map(
      [...element.querySelectorAll<HTMLButtonElement>('[data-ripple-node]')].map((button) => [
        button.dataset.rippleNode,
        button,
      ]),
    );
    const update = () => {
      const origin = element.getBoundingClientRect();
      const bounds = (key: string): Bounds => {
        const box = buttons.get(key)!.getBoundingClientRect();
        return {
          left: box.left - origin.left,
          right: box.right - origin.left,
          middleY: box.top - origin.top + box.height / 2,
        };
      };
      setLayout({
        graph,
        paths: graph.overviewEdges.map((edge) => ({
          id: edge.id,
          d: edgePath(bounds(edgeFrom(edge)), bounds(edgeTo(edge))),
        })),
      });
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    for (const button of buttons.values()) observer.observe(button);
    update();
    return () => observer.disconnect();
  }, [graph]);

  const snapshot = decision.inputs.snapshot;
  const change = evaluation?.valid ? evaluation.exposureChanges : null;
  const affected = evaluation?.valid ? evaluation.postTransferExposure : null;
  const obligationById = new Map(
    snapshot.obligations.map((obligation) => [obligation.id, obligation]),
  );
  const receiptById = new Map(snapshot.expectedReceipts.map((receipt) => [receipt.id, receipt]));
  const milestoneById = new Map(snapshot.milestones.map((milestone) => [milestone.id, milestone]));
  const account = (id: string) => accountLabel(snapshot.businessId, id);
  function name({ type, id }: RippleNode) {
    if (type === 'MILESTONE') return milestoneById.get(id)?.name ?? id;
    const accountId =
      type === 'OBLIGATION'
        ? obligationById.get(id)?.fundingAccountId
        : receiptById.get(id)?.destinationAccountId;
    return accountId ? account(accountId) : id;
  }
  function receiptStatus(id: string) {
    if (change?.newlyExposed.receiptIds.includes(id)) return 'Newly exposed';
    if (change?.preExistingRemaining.receiptIds.includes(id)) return 'Previously exposed';
    return 'Contingent exposure';
  }
  const selectedKey = selected && nodeKey(selected.type, selected.id);
  const linked = graph.edges.filter(
    (edge) => edgeFrom(edge) === selectedKey || edgeTo(edge) === selectedKey,
  );
  const showAll = graph.nodes.size > graph.visible.size;
  const choosePlan = (value: boolean) => {
    setUseAlternative(value);
    setChosen('');
  };
  const relationship = (edge: DependencyEdge) => (
    <li key={edge.id} data-prerequisite={edge.id}>
      {name({ type: edge.fromNodeType, id: edge.fromNodeId })} ({edge.fromNodeId}) is a prerequisite
      for {name({ type: edge.toNodeType, id: edge.toNodeId })} ({edge.toNodeId}).
    </li>
  );
  return (
    <section className="fg-experience-panel fg-ripple" aria-labelledby="fg-ripple-title">
      <h2 id="fg-ripple-title">Follow the financial ripple</h2>
      <p className="fg-muted">Recorded pathways from obligations to expected receipts.</p>
      {alternative && hasProposal && (
        <div className="fg-ripple-tabs" aria-label="Plan shown on ripple map" role="group">
          <button
            type="button"
            className="fg-button"
            aria-pressed={!isAlternative}
            onClick={() => choosePlan(false)}
          >
            Your proposal
          </button>
          <button
            type="button"
            className="fg-button"
            aria-pressed={isAlternative}
            onClick={() => choosePlan(true)}
          >
            Funding option
          </button>
        </div>
      )}
      {selected ? (
        <>
          <div className="fg-ripple-map" ref={map}>
            <svg className="fg-ripple-lines" aria-hidden="true" focusable="false">
              <defs>
                <marker
                  id={marker}
                  viewBox="0 0 8 8"
                  refX="8"
                  refY="4"
                  markerWidth="5"
                  markerHeight="5"
                  orient="auto"
                >
                  <path d="M 0 0 L 8 4 L 0 8 z" fill="currentColor" />
                </marker>
              </defs>
              {paths.map(({ id, d }) => (
                <path key={id} d={d} markerEnd={`url(#${marker})`} data-ripple-edge={id} />
              ))}
            </svg>
            {graph.groups
              .filter(({ overview }) => overview.length > 0)
              .map(({ type, overview }) => (
                <div key={type} className="fg-ripple-column">
                  {overview.map((node) => {
                    const key = nodeKey(type, node.id);
                    const receipt = type === 'RECEIPT' ? receiptById.get(node.id) : undefined;
                    return (
                      <button
                        key={key}
                        type="button"
                        className="fg-ripple-node"
                        data-type={type}
                        data-ripple-node={key}
                        aria-pressed={key === selectedKey}
                        aria-controls="fg-ripple-inspector"
                        onClick={() => setChosen(key)}
                      >
                        <small>{typeLabel[type]}</small>
                        <strong>{name(node)}</strong>
                        <span className="fg-node-reference">{node.id}</span>
                        {receipt && (
                          <span>
                            {usd(receipt.amountCents)} · {receiptStatus(node.id)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
          </div>
          <div id="fg-ripple-inspector" className="fg-ripple-inspector" aria-live="polite">
            <strong>
              {name(selected)} · {typeLabel[selected.type]} <small>{selected.id}</small>
            </strong>
            {selected.type === 'OBLIGATION' && (
              <p>
                This obligation may be affected. The account shortfall is not allocated to
                individual obligations.
              </p>
            )}
            {selected.type === 'RECEIPT' && <p>{receiptStatus(selected.id)}</p>}
            {linked.length ? (
              <ul>{linked.map(relationship)}</ul>
            ) : (
              <p>No recorded edge connects this affected entity.</p>
            )}
          </div>
          <details>
            <summary>
              {showAll
                ? `Overview shows ${graph.visible.size} of ${graph.nodes.size} entities · All recorded paths`
                : 'All recorded paths'}
            </summary>
            {graph.edges.length > 0 ? (
              <ul>{graph.edges.map(relationship)}</ul>
            ) : (
              <p>No recorded paths for these affected entities.</p>
            )}
            {showAll && (
              <ul className="fg-ripple-more" aria-label="Other affected entities">
                {[...graph.nodes]
                  .filter(([key]) => !graph.visible.has(key))
                  .map(([key, node]) => (
                    <li key={key}>
                      <button
                        className="fg-button"
                        type="button"
                        aria-controls="fg-ripple-inspector"
                        aria-pressed={key === selectedKey}
                        onClick={() => {
                          setChosen(key);
                          document
                            .getElementById('fg-ripple-inspector')
                            ?.scrollIntoView({ block: 'nearest' });
                        }}
                      >
                        {name(node)} · {typeLabel[node.type]} · {node.id}
                      </button>
                    </li>
                  ))}
              </ul>
            )}
          </details>
        </>
      ) : (
        <p className="fg-ripple-empty">
          {affected
            ? 'No affected dependency paths were identified for this plan.'
            : 'No post-transfer dependency assessment is available.'}
        </p>
      )}
      <p className="fg-muted">
        Receipt exposure is contingent. It does not establish a loss or delay.
      </p>
      {evaluation?.valid && change && (
        <details>
          <summary>Baseline and remaining receipt exposure</summary>
          <p>
            Baseline {usd(evaluation.baselineExposure.receipts.totalAmountCents)} · Still exposed{' '}
            {usd(change.preExistingRemaining.totalAmountCents)} · No longer identified{' '}
            {usd(change.noLongerIdentified.totalAmountCents)}
          </p>
        </details>
      )}
      {evaluation?.valid && evaluation.postTransfer && (
        <details>
          <summary>Projected settled cash after transfer</summary>
          <Positions
            title="Post-transfer account positions"
            decision={decision}
            funding={evaluation.postTransfer}
          />
        </details>
      )}
    </section>
  );
}
