// pdf-lib expects synchronous zlib wrappers. Only expose the two required operations.
const {zlibSync, unzlibSync}=require('fflate')
exports.inflate = data => unzlibSync(data)
exports.deflate = data => zlibSync(data)
