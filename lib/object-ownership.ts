// Every object a person stores lives under their own prefix, and every read,
// delete or signature checks it. The bucket holds other people's files (and
// other apps'), so a pathname from a client proves nothing by itself.
export const userObjectPrefix = (userId: string) => `u/${userId}/`;

export function ownsObject(userId: string, pathname: unknown): pathname is string {
  return (
    typeof pathname === 'string' &&
    pathname.startsWith(userObjectPrefix(userId)) &&
    !pathname.split('/').some((segment) => segment === '..' || segment === '.')
  );
}
