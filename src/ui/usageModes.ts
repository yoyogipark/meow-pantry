/** 用药方式：记用药和核销药品共用。第三项是选中后写在下面的说明。 */
export const usageModes = [
  ['single', '单次使用', '一次用完，比如驱虫滴剂'], ['continuous', '连续使用', '分几天用，比如滴耳液、药片']
] as const;
