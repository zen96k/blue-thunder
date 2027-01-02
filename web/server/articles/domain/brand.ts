declare const brand: unique symbol

/** 検査または変換を行う関数だけが作成できる値の型。検査前の値との取り違えを、型の検査で検出する。 */
export type Brand<Value, Name extends string> = Value & {
  readonly [brand]: Name
}
