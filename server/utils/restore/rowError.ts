/** A damaged row in the file. Its message is safe to show the user; `table` is what logs may name. */
export class RestoreRowError extends Error {
  constructor(
    message: string,
    readonly table: string
  ) {
    super(message)
    this.name = 'RestoreRowError'
  }
}
