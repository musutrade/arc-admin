export function matchesRole(
  name: string,
  code: string,
  active: boolean,
  status: string,
  search: string,
): boolean {
  const matchesStatus = status === 'all' || (status === 'active') === active;
  return matchesStatus && `${name} ${code}`.toLowerCase().includes(search.trim().toLowerCase());
}
