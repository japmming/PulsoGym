/** Helpers de presentación compartidos entre el panel y los resúmenes. */
const AVATAR_COLORS = ['peach', 'blue', 'lilac', 'mint', 'yellow']

export function memberInitials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part[0] ?? '')
    .join('')
    .toUpperCase()
}

export function memberColor(name: string) {
  return AVATAR_COLORS[[...name].reduce((total, char) => total + char.charCodeAt(0), 0) % AVATAR_COLORS.length]
}
