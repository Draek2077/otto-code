// OTTO(storage): AsyncStorage's web merge helper ships types outside its export map.
declare module "merge-options" {
  export default function mergeOptions(
    this: { concatArrays: boolean; ignoreUndefined: boolean },
    ...values: unknown[]
  ): unknown;
}
