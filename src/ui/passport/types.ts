/** 成长印记里的一枚印章。 */
export interface PassportStamp {
  id: string;
  type: 'birth' | 'birthday' | 'arrival' | 'sterilization';
  date: string;
  label: string;
  /** 几岁生日，只有生日印章有。 */
  age?: number;
}

export interface PassportView {
  name: string;
  pinyin: string;
  /** 第几只猫，例如 001。 */
  ordinal: string;
  sex: 'male' | 'female' | '';
  birthDate: string;
  breed: string;
  coatColor: string;
  sterilized: boolean | undefined;
  photoUrl: string;
  today: string;
  stamps: PassportStamp[];
}
