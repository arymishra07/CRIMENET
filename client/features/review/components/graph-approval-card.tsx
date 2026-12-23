import { useTranslations } from 'next-intl';
import { Card, CardHeader, CardTitle, CardContent, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

interface GraphApprovalCardProps {
  targetCaseId: string;
  proposedNodes: Array<{ id: string; label: string; properties: any }>;
  proposedEdges: Array<{ source: string; target: string; type: string }>;
  reasoning: string;
  onApprove: () => void;
  onReject: () => void;
}

export function GraphApprovalCard({
  targetCaseId,
  proposedNodes,
  proposedEdges,
  reasoning,
  onApprove,
  onReject
}: GraphApprovalCardProps) {
  const t = useTranslations('Review');
  const tCommon = useTranslations('Common');

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('graphApproval')} - Case {targetCaseId}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <h4 className="font-semibold text-sm">Reasoning</h4>
          <p className="text-sm text-muted-foreground bg-muted p-2 rounded">{reasoning}</p>
        </div>
        
        <div className="grid grid-cols-2 gap-4">
          <div>
            <h4 className="font-semibold text-sm mb-2">Proposed Nodes ({proposedNodes.length})</h4>
            <ul className="text-xs space-y-1 bg-muted/50 p-2 rounded max-h-32 overflow-auto">
              {proposedNodes.map(n => (
                <li key={n.id}><strong>{n.label}</strong>: {JSON.stringify(n.properties)}</li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="font-semibold text-sm mb-2">Proposed Edges ({proposedEdges.length})</h4>
            <ul className="text-xs space-y-1 bg-muted/50 p-2 rounded max-h-32 overflow-auto">
              {proposedEdges.map((e, i) => (
                <li key={i}>{e.source} ➔ <strong>{e.type}</strong> ➔ {e.target}</li>
              ))}
            </ul>
          </div>
        </div>
      </CardContent>
      <CardFooter className="flex justify-end gap-2">
        <Button variant="outline" onClick={onReject}>{tCommon('reject')}</Button>
        <Button onClick={onApprove}>{tCommon('confirm')}</Button>
      </CardFooter>
    </Card>
  );
}
