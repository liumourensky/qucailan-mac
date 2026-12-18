import { zlibSync, unzlibSync } from 'fflate'
export default { deflate: zlibSync, inflate: unzlibSync }
