const ROUTE = "Decatur, Georgia|Savannah, Georgia|Augusta, Georgia|Macon, Georgia|Athens, Georgia|Columbus, Georgia|Roswell, Georgia|Marietta, Georgia|Birmingham, Alabama|Huntsville, Alabama|Little Rock, Arkansas|Phoenix, Arizona|Sacramento, California|Denver, Colorado|Hartford, Connecticut|Wilmington, Delaware|Tallahassee, Florida|Boise, Idaho|Springfield, Illinois|Fort Wayne, Indiana|Des Moines, Iowa|Topeka, Kansas|Lexington, Kentucky|Baton Rouge, Louisiana|Portland, Maine|Annapolis, Maryland|Worcester, Massachusetts|Grand Rapids, Michigan|Duluth, Minnesota|Jackson, Mississippi|Springfield, Missouri|Billings, Montana|Lincoln, Nebraska|Reno, Nevada|Manchester, New Hampshire|Trenton, New Jersey|Santa Fe, New Mexico|Albany, New York|Asheville, North Carolina|Fargo, North Dakota|Akron, Ohio|Norman, Oklahoma|Eugene, Oregon|Harrisburg, Pennsylvania|Providence, Rhode Island|Charleston, South Carolina|Sioux Falls, South Dakota|Knoxville, Tennessee|Waco, Texas|Provo, Utah|Burlington, Vermont|Richmond, Virginia|Spokane, Washington|Charleston, West Virginia|Madison, Wisconsin|Cheyenne, Wyoming".split("|");

export function nextResearch(state, limit = 2) {
  const count = ROUTE.length;
  const cursor = Number.isInteger(state?.settings?.researchCursor) ? state.settings.researchCursor : 0;
  const start = ((cursor % count) + count) % count;
  const places = Array.from({ length: Math.min(limit, count) }, (_, index) => ROUTE[(start + index) % count]);
  return { cursor: start, places, next: ROUTE[(start + places.length) % count], count };
}
