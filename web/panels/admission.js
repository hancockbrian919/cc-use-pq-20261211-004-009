const titles = { supplemented: '截点后补录准入', 'on-time': '按时入账' };

export function admissionTag(record) {
  return record.screeningAdmission ? titles[record.screeningAdmission] : '未设卡口';
}

export function admissionTitle(admission) {
  return admission ? titles[admission] : '未设卡口';
}
