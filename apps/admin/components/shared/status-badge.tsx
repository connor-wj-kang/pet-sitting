import { Badge } from "@/components/ui/badge";
import { getStatusBadgeVariant, getStatusLabel } from "@/lib/formatters";

type StatusBadgeProps = {
  label?: string;
  status: string;
};

const StatusBadge = ({ label, status }: StatusBadgeProps) => {
  return (
    <Badge variant={getStatusBadgeVariant(status)}>
      {label ?? getStatusLabel(status)}
    </Badge>
  );
};

export default StatusBadge;
